import { orderBlocks, comparisonData, programText, type QuestionStructure } from "../../../../shared/structuredQuestions";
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
    const key = question.answer as { program?: string; reference?: string; witnesses?: { input: number }[] } | null;
    return <div className="space-y-2">
      <p>整数范围 {data.min} 至 {data.max}</p>
      {(["A", "B"] as const).map(id => <div key={id} className="rounded bg-muted p-2">
        <strong>程序 {id}</strong>
        <pre className="whitespace-pre-wrap break-all font-mono">{programText(data.programs[id])}</pre>
      </div>)}
      {showAnswer && key && <>
        <p>标准表达式 <code>{key.reference}</code></p>
        {key.program && key.witnesses?.length ? <p>程序 {key.program} 符合要求，反例如 x = {key.witnesses[0]?.input}（共 {key.witnesses.length} 个）。</p>
          : <p>请在编辑器中验证程序及反例。</p>}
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
