import { useRef, useState, type PointerEvent } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, GripVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { newId } from "@/lib/id";
import { draggedDepth, flatIndents, maxOrderDepth, moveBlock, type CodeBlock, type Indents, type OrderAnswer } from "../../../../shared/structuredQuestions";
import type { OrderCasebook } from "./casebook";
import { shuffleOrder } from "./code-order";

/** Keep the reference layout separate from the shuffled, flush-left public blocks. */
export function toggleIndent(draft: OrderCasebook): OrderCasebook {
  const parts: string[] = [];
  const levels: number[] = [];
  if (draft.indents) {
    for (const block of draft.blocks) {
      const level = draft.indents[block.id] ?? 0;
      if (parts.length && (level || /^(else\s*:|elif\b)/.test(block.code))) {
        parts[parts.length - 1] += "\n" + "    ".repeat(level) + block.code;
      } else parts.push(block.code);
    }
  } else {
    for (const block of draft.blocks) {
      for (const line of block.code.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const spaces = line.length - line.trimStart().length;
        if (line.includes("\t") || spaces % 4 || spaces > 4 * maxOrderDepth) {
          throw new Error("请用 4 个空格表示一级缩进，最多两级，不能用制表符");
        }
        parts.push(line.trim());
        levels.push(spaces / 4);
      }
    }
    if (parts.length > 12) throw new Error("拆分后超过 12 行，请将初始化移到已给代码或减少行数");
  }
  const minimum = parts.length ? 2 : draft.blocks.length;
  while (parts.length < minimum) parts.push("");
  const blocks = parts.map(code => ({ id: newId("b"), code }));
  const ids = blocks.map(b => b.id);
  const indents = draft.indents ? undefined : Object.fromEntries(ids.map((id,i) => [id,levels[i] ?? 0]));
  return { ...draft, blocks, indents, initial: shuffleOrder(ids, [ids]), missingReference: false, verification: undefined };
}

export function DepthButtons({ depth, label, set }: { depth: number; label: string; set: (n: number) => void }) {
  return <>{[-1,1].map(step => <Button key={step} type="button" variant="ghost" size="icon-sm"
    aria-label={`${step < 0 ? "减少" : "增加"}${label}缩进`} title={`当前 ${depth} 级 · ${step < 0 ? "减少" : "增加"}缩进`}
    disabled={depth + step < 0 || depth + step > maxOrderDepth} onClick={() => set(depth+step)}>
    {step < 0 ? <ArrowLeft/> : <ArrowRight/>}
  </Button>)}</>;
}

interface Preview { from: number; to: number; level: number }

export function IndentTrial({ blocks, order, indents = flatIndents(order), update }: {
  blocks: CodeBlock[]; order: string[]; indents?: Indents; update: (value: OrderAnswer) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const active = useRef<{pointer: number; x: number; from: number} | null>(null);
  const [preview,setPreview] = useState<Preview>();
  function apply(from: number, to: number, level = indents[order[from]]) {
    if (!order[to] || level < 0 || level > maxOrderDepth || (from === to && level === indents[order[from]])) return;
    update({order: moveBlock(order,from,to),indents: {...indents,[order[from]]:level}});
  }
  function cancel() {
    active.current = null;
    setPreview(undefined);
  }
  function target(e: PointerEvent) {
    const drag = active.current;
    if (!drag || e.pointerId !== drag.pointer || !list.current) return;
    const rect = list.current.getBoundingClientRect();
    if (e.clientX < rect.left - 32 || e.clientX > rect.right + 32 || e.clientY < rect.top - 32 || e.clientY > rect.bottom + 32) return;
    const row = Array.from(list.current.children).findIndex(node => e.clientY <= node.getBoundingClientRect().bottom + 3);
    return {from:drag.from, to:row < 0 ? order.length-1 : row, level:draggedDepth(indents[order[drag.from]],e.clientX-drag.x)};
  }
  return <>
    <p className="text-xs text-muted-foreground">上下拖动换行，左右拖动调缩进。斜拖可同时调整。每级 4 个空格。</p>
    <div ref={list} className="space-y-1.5">
      {order.map((id,i) => {
        const depth = indents[id];
        const drop = preview?.to === i;
        const text = blocks.find(b => b.id === id)?.code || "待填写";
        return <div key={id} className={`flex flex-wrap items-center gap-1 rounded border px-1 ${drop ? 'border-primary bg-accent' : 'bg-background'}`}>
          <button type="button" aria-label={`试答块 ${i+1}，缩进 ${depth} 级，方向键移动`}
            className="flex min-h-10 min-w-32 flex-1 touch-none select-none items-center gap-1 text-left font-mono text-sm cursor-grab"
            onPointerDown={e => {
              if (!e.isPrimary || e.button !== 0 || active.current) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              active.current = {pointer:e.pointerId,x:e.clientX,from:i};
            }}
            onPointerMove={e=>{ if (active.current?.pointer === e.pointerId) setPreview(target(e)); }}
            onPointerUp={e=>{
              if (active.current?.pointer !== e.pointerId) return;
              const drag=target(e);
              cancel();
              if (drag) apply(drag.from,drag.to,drag.level);
            }}
            onPointerCancel={cancel} onLostPointerCapture={cancel}
            onKeyDown={e=>{
              if (e.key === 'Escape' && active.current) { e.preventDefault(); e.stopPropagation(); cancel(); return; }
              if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) return;
              e.preventDefault();
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') apply(i,i+(e.key==='ArrowUp'?-1:1));
              else apply(i,i,depth+(e.key==='ArrowLeft'?-1:1));
            }}>
            <GripVertical className="size-4 shrink-0 text-muted-foreground"/>
            <code className="min-w-0 whitespace-pre-wrap break-all" style={{paddingLeft:`${4*(drop?preview.level:depth)}ch`}}>
              {drop ? blocks.find(b=>b.id===order[preview.from])?.code : text}
            </code>
          </button>
          {drop && <span className="text-xs">缩进 {preview.level} 级</span>}
          <div className="flex">
            {[-1,1].map(step=><Button type="button" key={step} size="icon-sm" variant="ghost" disabled={!order[i+step]}
              aria-label={`${step<0?'上移':'下移'}试答块 ${i+1}`} onClick={()=>apply(i,i+step)}>{step<0?<ArrowUp/>:<ArrowDown/>}</Button>)}
            <DepthButtons label={`试答块 ${i+1}`} depth={depth} set={n=>apply(i,i,n)}/>
          </div>
        </div>;
      })}
    </div>
  </>;
}
