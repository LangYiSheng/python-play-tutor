import {
  goalText, goalLabels, orderBlocks, comparisonData, displayProbe, displayReturn, inputHint,
  isStructuredV2, unknownStructure, orderSource, orderedStatements, type QuestionStructure, type Probe,
} from "../../../../shared/structuredQuestions";
import { CaseResults, trialReport } from "./case-results";
import type { CompareKeyV2, OrderKeyV2 } from "./casebook";
import type { ComparisonKey } from "./code-compare";
import { readOrders } from "./code-order";

interface PreviewQuestion {
  kind: string;
  structure?: QuestionStructure | null;
  answer?: unknown;
}

export function StructuredPreview({ question, showAnswer }: { question: PreviewQuestion; showAnswer: boolean }) {
  if (unknownStructure(question.structure)) return <p role="alert">暂不支持此题目版本，请升级教师端。</p>;
  const structure = isStructuredV2(question.structure) ? question.structure : null;
  if (structure && "goal" in structure) {
    const key = showAnswer ? question.answer as {witness?: Probe} | null : null;
    return <div className="space-y-2">
      <p><strong>{goalLabels[structure.goal.type]}</strong> · {goalText(structure.goal)}</p>
      <pre className="whitespace-pre-wrap break-all rounded-md bg-muted/60 p-3 font-mono">{[structure.setup, structure.code].filter(Boolean).join("\n")}</pre>
      <p className="text-xs text-muted-foreground">输入变量 {structure.parameter} · {inputHint(structure.input)}</p>
      {showAnswer && structure.goal.type === "bug" && <div>
        <strong>标准程序</strong>
        <pre className="whitespace-pre-wrap break-all rounded-md bg-muted/60 p-3 font-mono">{structure.goal.reference}</pre>
      </div>}
      {key?.witness !== undefined && <p>参考输入 <code>{displayProbe(key.witness, structure.input)}</code></p>}
    </div>;
  }
  const secret = showAnswer && structure ? question.answer as ((OrderKeyV2 | CompareKeyV2) & { verification?: string }) | null : null;
  const tests = structure && "blocks" in structure && <>
    <strong className="block">公开用例 · {structure.tests.length}</strong>
    <CaseResults rows={trialReport(structure).rows} label="公开用例"/>
    {secret && <p className="text-xs text-muted-foreground">{secret.verification
      ? "运行结果符合预期，请核对题意。" : "设为可用时将自动验证全部用例。"}</p>}
  </>;
  if (question.kind === "code_compare") {
    const data = comparisonData(question.structure);
    if (!data) return null;
    const key = showAnswer ? question.answer as ComparisonKey | null : null;
    const example = key?.example;
    const compare = secret && "example" in secret ? secret : undefined;
    return <div className="space-y-2">
      <p>{data.parameter && <code>{data.parameter} · </code>}{inputHint(data.input)}</p>
      {data.setup && <pre className="whitespace-pre-wrap font-mono">{data.setup}</pre>}
      {(["A", "B"] as const).map(id => <div key={id} className="rounded bg-muted p-2">
        <strong>程序 {id}</strong>
        <pre className="whitespace-pre-wrap break-all font-mono">{data.programs[id]}</pre>
      </div>)}
      {compare && <div className="space-y-1 rounded bg-muted/50 p-2">
        <strong>正确程序 {compare.program} · 参考答案</strong>
        <p className="break-all">参考反例 <code>{displayProbe(compare.example.input, data.input)}</code></p>
        {compare.example.A !== undefined && compare.example.B !== undefined &&
          <p className="break-all">A 返回 {displayReturn(compare.example.A)}，B 返回 {displayReturn(compare.example.B)}</p>}
      </div>}
      {showAnswer && !structure && <>
        {key?.program && <p>正确程序 {key.program}</p>}
        {example && <p className="break-all">示例输入 <code>{displayProbe(example.input, data.input)}</code></p>}
        {example && example.A !== undefined && example.B !== undefined ?
          <p className="break-all">A 返回 {displayReturn(example.A)}，B 返回 {displayReturn(example.B)}</p>
          : <p>待运行示例，请打开编辑器验证后再审核。</p>}
      </>}
    </div>;
  }
  if (question.kind !== "code_order") return null;
  const blocks = orderBlocks(question.structure);
  const reference = secret && "reference_order" in secret ? secret.reference_order : undefined;
  const indents = secret && "reference_order" in secret ? secret.reference_indents : undefined;
  return <div className="space-y-2">
    {structure && <p className="text-muted-foreground">
      {structure.input.type === "stdin" ? "标准输入输出" : inputHint(structure.input)}
    </p>}
    <strong>初始代码块{structure && 'blocks' in structure && structure.can_indent ? ' · 可调整缩进' : ''}</strong>
    {structure && "blocks" in structure && structure.layout === "body" &&
      (structure.setup !== undefined
        ? <><p>输入变量 {structure.parameter}，检查 result</p><pre className="whitespace-pre-wrap font-mono">{structure.setup}</pre></>
        : <code className="block">def solve({structure.parameter}):</code>)}
    {blocks.map((block, i) => <div className="flex gap-3 rounded bg-muted p-2" key={block.id}>
      <span className="text-muted-foreground">{i + 1}</span>
      <pre className="min-w-0 whitespace-pre-wrap break-all font-mono">{block.code}</pre>
    </div>)}
    {tests}
    {reference && structure && "blocks" in structure && <div className="space-y-1 rounded bg-muted/50 p-2">
      <strong>一种参考解 · {reference.map(id => blocks.findIndex(block => block.id === id) + 1).join(" → ")}</strong>
      <pre className="whitespace-pre-wrap break-all font-mono">{"setup" in structure
        ? [structure.setup, orderedStatements(structure, reference, indents)].filter(Boolean).join("\n")
        : orderSource(structure, reference, indents)}</pre>
      <p className="text-xs text-muted-foreground">通过全部公开用例的其他排法也算正确。</p>
    </div>}
    {!structure && showAnswer && readOrders(question.answer).map(row => <p key={row.join()}>
      正确顺序 {row.map(id => blocks.findIndex(b => b.id === id) + 1).join(" → ")}
    </p>)}
  </div>;
}
