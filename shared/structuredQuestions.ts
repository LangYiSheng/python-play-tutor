/** Public data and student drafts only. Solutions are never part of a question shape. */
export interface CodeBlock { id: string; code: string }
export interface OrderStructure { blocks: CodeBlock[] }
export interface OrderAnswer { order: string[] }
export type QuestionStructure = OrderStructure;

export function restoreOrder(value: unknown): OrderAnswer | null {
  if (!value || typeof value !== 'object' || !('order' in value)) return null;
  const ids = value.order;
  return Array.isArray(ids) && ids.length <= 12 && ids.every(id => typeof id === 'string')
    ? { order: [...ids] } : null;
}

export function orderBlocks(structure?: QuestionStructure | null): CodeBlock[] {
  return structure && 'blocks' in structure ? structure.blocks : [];
}

export function completeOrder(blocks: readonly CodeBlock[], draft: unknown): boolean {
  const ids = restoreOrder(draft)?.order;
  if (!ids || ids.length < 2 || ids.length !== blocks.length) return false;
  const present = new Set(ids);
  return present.size === ids.length && blocks.every(b => present.has(b.id))
    && blocks.some((b, i) => b.id !== ids[i]);
}

export function moveBlock(ids: readonly string[], from: number, to: number): string[] {
  const result = [...ids];
  if (from >= 0 && to >= 0 && from < ids.length && to < ids.length) {
    result.splice(to, 0, ...result.splice(from, 1));
  }
  return result;
}
