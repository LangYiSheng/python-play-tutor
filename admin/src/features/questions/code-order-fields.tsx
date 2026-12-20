import { ArrowDown, ArrowUp, Plus, Shuffle, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { newId } from "@/lib/id";
import { moveBlock, type CodeBlock, type Indents } from "../../../../shared/structuredQuestions";
import { DepthButtons } from "./indent-order";
import { orderPayload, shuffleOrder, type OrderDraft } from "./code-order";

export function CodeOrderFields({ order, setOrder, setDirty }: {
  order?: OrderDraft; setOrder: (draft: OrderDraft) => void; setDirty: (dirty: boolean) => void;
}) {
  const [trial, setTrial] = useState<string[] | null>(null);
  const [message, setMessage] = useState("");
  if (!order) return null;
  const { blocks, initial, alternatives } = order;
  const current = trial ?? initial;
  function update(next: OrderDraft) {
    setTrial(null);
    setMessage("");
    setDirty(true);
    setOrder(next);
  }
  function check(action: "shuffle" | "check") {
    try {
      const { answer } = orderPayload(order);
      if (action === "shuffle") {
        const next = shuffleOrder(blocks.map(b => b.id), answer.orders);
        update({ blocks, alternatives, initial: next });
      } else {
        const lines = blocks.map(block => block.code.trimEnd());
        if (lines.some(line => !line.trim()) || new Set(lines).size !== blocks.length) {
          throw new Error("请填写每个代码块，并把重复的语句与上下文合并");
        }
        if (answer.orders.some(row => row.join() === initial.join())) {
          throw new Error("初始顺序已是正确答案，请重新打乱题面");
        }
        setMessage(answer.orders.some(row => row.join() === current.join()) ? "顺序正确" : "与已设置的正确顺序不符");
      }
    } catch (error) { setMessage((error as Error).message); }
  }
  return <div className="space-y-3">
    <ReferenceBlocks blocks={blocks} update={(next, resized) => {
      const ids = next.map(block => block.id);
      update({ blocks: next, initial: resized ? shuffleOrder(ids, [ids]) : initial, alternatives });
    }} legacy/>
    <details>
      <summary className="cursor-pointer text-sm">其他正确顺序（可选）</summary>
      <Textarea className="mt-2" rows={2} aria-label="其他正确顺序" placeholder="每行一组代码块编号，例如 2 1 3"
        value={alternatives} onChange={e => update({ ...order, alternatives: e.target.value })}/>
    </details>
    <div className="space-y-2 rounded-md border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm">学生视角试答</strong>
        <Button type="button" size="sm" variant="outline" onClick={() => check("shuffle")}><Shuffle/>重新打乱题面</Button>
      </div>
      <TrialBlocks blocks={blocks} current={current} onMove={ids => { setTrial(ids); setMessage(""); }}/>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={() => check("check")}>检查顺序</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => {setTrial(null);setMessage("");}}>重置试答</Button>
        <span role="status" className="text-sm">{message}</span>
      </div>
    </div>
  </div>;
}

export function ReferenceBlocks({ blocks, update, legacy, indents, setDepth }: {
  blocks: CodeBlock[]; update: (blocks: CodeBlock[], resized: boolean) => void; legacy?: boolean;
  indents?: Indents; setDepth?: (id: string, level: number) => void;
}) {
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Label>{legacy ? "按正确顺序填写代码块" : "按一种参考顺序填写代码块"}</Label>
      <Button type="button" size="sm" variant="outline" disabled={blocks.length >= 12}
        onClick={() => update([...blocks, { id: newId("b"), code: "" }], true)}><Plus/>添加代码块</Button>
    </div>
    <p className="text-xs text-muted-foreground">{indents ? "每块一行顶格代码。用左右箭头设置参考缩进（0–2 级），学生初始看到的代码均顶格。" : "每块可写多行，缩进保持原样。"}学生须用完全部代码块。{legacy ? "若有多种正确排法，请在下方逐一列出。" : "其他排法只要通过全部公开用例也算正确。"}</p>
    {blocks.map((b, i) => <div key={b.id} className="flex items-start gap-2">
      <span className="pt-2 text-sm tabular-nums">{i + 1}</span>
      <Textarea rows={1} className="min-h-10 min-w-0 font-mono" aria-label={"代码块 " + (i + 1)} maxLength={2000} spellCheck={false}
        style={indents ? {paddingLeft:`calc(0.75rem + ${4 * indents[b.id]}ch)`} : undefined}
        value={b.code} onChange={e => update(blocks.map(block => block === b ? { ...b, code: e.target.value } : block), false)}/>
      {indents && setDepth && <DepthButtons depth={indents[b.id]} label={`参考块 ${i+1}`} set={n=>setDepth(b.id,n)}/>}
      {!legacy && [-1, 1].map(step => <Button type="button" key={step} size="icon-sm" variant="ghost"
        title={step < 0 ? "上移参考块" : "下移参考块"} disabled={!blocks[i + step]}
        aria-label={(step < 0 ? "上移" : "下移") + "参考块 " + (i + 1)} onClick={() => {
          const next = [...blocks];
          next.splice(i, 1);
          next.splice(i + step, 0, b);
          update(next, false);
        }}>{step < 0 ? <ArrowUp/> : <ArrowDown/>}</Button>)}
      <Button type="button" size="icon" variant="ghost" aria-label={"删除代码块 " + (i + 1)} disabled={blocks.length <= 2}
        onClick={() => update(blocks.filter(block => block !== b), true)}><Trash2/></Button>
    </div>)}
  </>;
}

export function TrialBlocks({ blocks, current, onMove }: {
  blocks: CodeBlock[]; current: string[]; onMove: (order: string[]) => void;
}) {
  return <>
      {current.map((id, i) => <div key={id} className="flex items-center gap-1 rounded border bg-background px-2">
        <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-sm">{blocks.find(b => b.id === id)?.code || "待填写"}</pre>
        {[-1, 1].map(step => <Button type="button" variant="ghost" size="icon" key={step} disabled={!current[i + step]}
          aria-label={(step < 0 ? "上移" : "下移") + "试答块 " + (i + 1)}
          onClick={() => onMove(moveBlock(current, i, i + step))}>
          {step < 0 ? <ArrowUp/> : <ArrowDown/>}
        </Button>)}
      </div>)}
  </>;
}
