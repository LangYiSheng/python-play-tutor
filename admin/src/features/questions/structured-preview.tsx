import { orderBlocks, comparisonData, displayProbe, displayReturn, inputHint, type QuestionStructure } from "../../../../shared/structuredQuestions";
import type { ComparisonKey } from "./code-compare";
import { readOrders } from "./code-order";

interface PreviewQuestion {
  kind: string;
  structure?: QuestionStructure | null;
  answer?: unknown;
}

export function StructuredPreview({ question, showAnswer }: { question: PreviewQuestion; showAnswer: boolean }) {
  if (question.kind === "code_compare") {
    const data = comparisonData(question.structure);
    if (!data) return null;
    const key = question.answer as ComparisonKey | null;
    const example = key?.example;
    return <div className="space-y-2">
      <p>{inputHint(data.input)}</p>
      {(["A", "B"] as const).map(id => <div key={id} className="rounded bg-muted p-2">
        <strong>程序 {id}</strong>
        <pre className="whitespace-pre-wrap break-all font-mono">{data.programs[id]}</pre>
      </div>)}
      {showAnswer && <>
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
  return <div className="space-y-2">
    <strong>初始代码块</strong>
    {blocks.map((block, i) => <div className="flex gap-3 rounded bg-muted p-2" key={block.id}>
      <span className="text-muted-foreground">{i + 1}</span>
      <pre className="min-w-0 whitespace-pre-wrap break-all font-mono">{block.code}</pre>
    </div>)}
    {showAnswer && readOrders(question.answer).map(row => <p key={row.join()}>
      正确顺序 {row.map(id => blocks.findIndex(b => b.id === id) + 1).join(" → ")}
    </p>)}
  </div>;
}
