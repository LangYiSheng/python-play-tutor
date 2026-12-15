import type { Question } from "@/lib/types";
import { orderBlocks } from "../../../../shared/structuredQuestions";
import { readOrders } from "./code-order";

export function StructuredPreview({ question, showAnswer }: { question: Question; showAnswer: boolean }) {
  if (question.kind !== "code_order") return null;
  const blocks = orderBlocks(question.structure);
  return <div className="space-y-2">
    <strong>初始代码块</strong>
    {blocks.map((block, i) => <div className="flex gap-3 rounded bg-muted p-2" key={block.id}>
      <span className="text-muted-foreground">{i + 1}</span>
      <pre className="min-w-0 whitespace-pre-wrap break-all font-mono">{block.code}</pre>
    </div>)}
    {showAnswer && readOrders(question.answer).map(row => <p key={row.join()}>
      正确顺序　{row.map(id => blocks.findIndex(b => b.id === id) + 1).join(" → ")}
    </p>)}
  </div>;
}
