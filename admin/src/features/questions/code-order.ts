import { newId } from "@/lib/id";
import type { Question } from "@/lib/types";
import { orderBlocks, type CodeBlock } from "../../../../shared/structuredQuestions";

export interface OrderDraft {
  blocks: CodeBlock[];
  initial: string[];
  alternatives: string;
}

export function shuffleOrder(ids: string[], excluded: string[][]): string[] {
  const blocked = new Set(excluded.map(order => order.join()));
  const shuffled = [...ids];
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  if (!blocked.has(shuffled.join())) return shuffled;
  if (excluded.length === 1 && shuffled.length > 1) {
    [shuffled[0], shuffled[1]] = [shuffled[1]!, shuffled[0]!];
    return shuffled;
  }
  // At most twelve solutions are allowed. Stop at the first non-solution, even with a fixed RNG.
  function find(prefix: string[], remaining: string[]): string[] | undefined {
    if (!remaining.length) return blocked.has(prefix.join()) ? undefined : prefix;
    for (const id of remaining) {
      const result = find([...prefix, id], remaining.filter(other => other !== id));
      if (result) return result;
    }
    return undefined;
  }
  const result = find([], shuffled);
  if (!result) throw new Error("所有排列都已设为正确答案，请检查备选顺序");
  return result;
}

export function readOrders(value: unknown): string[][] {
  if (!value || typeof value !== "object" || !("orders" in value) || !Array.isArray(value.orders)) return [];
  return value.orders.filter((row): row is string[] => Array.isArray(row) && row.every(id => typeof id === "string"));
}

export function orderDraft(question?: Question | null): OrderDraft {
  const blocks = orderBlocks(question?.structure);
  const [first, ...rest] = readOrders(question?.answer);
  if (blocks.length) {
    const initial = blocks.map(b => b.id);
    const order = first ?? initial;
    return {
      blocks: order.map(id => blocks.find(b => b.id === id)!),
      initial,
      alternatives: rest.map(row => row.map(id => order.indexOf(id) + 1).join(" ")).join("\n"),
    };
  }
  const empty = Array.from({ length: 3 }, () => ({ id: newId("b"), code: "" }));
  const ids = empty.map(b => b.id);
  return { blocks: empty, initial: shuffleOrder(ids, [ids]), alternatives: "" };
}

export function orderPayload(draft?: OrderDraft) {
  if (!draft) throw new Error("请先填写代码块");
  const ids = draft.blocks.map(block => block.id);
  const orders = [ids];
  for (const line of draft.alternatives.split(/\r?\n/).map(row => row.trim()).filter(Boolean)) {
    const values = line.split(/[\s,，]+/);
    const order = values.map(n => ids[Number(n) - 1]);
    if (order.length !== ids.length || new Set(order).size !== ids.length || order.some(id => !id)) {
      throw new Error("每行备选顺序都要包含所有代码块编号，且不能重复");
    }
    if (orders.some(row => row.join() === order.join())) throw new Error("不能重复设置同一种正确顺序");
    if (orders.length >= 12) throw new Error("最多设置 12 组正确顺序（含首组）");
    orders.push(order as string[]);
  }
  const blocks = draft.initial.map(id => draft.blocks.find(block => block.id === id)!);
  return { structure: { blocks }, answer: { orders } };
}
