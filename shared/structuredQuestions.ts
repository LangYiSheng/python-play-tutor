/** Public data and student drafts only. Solutions are never part of a question shape. */
export interface CodeBlock { id: string; code: string }
export interface OrderStructure { blocks: CodeBlock[] }
export interface OrderAnswer { order: string[] }
export interface ComparisonStructure { programs: { A: string; B: string }; min: number; max: number }
export interface ComparisonAnswer { program: "A" | "B" | null; input: number | null }
export type QuestionStructure = OrderStructure | ComparisonStructure;

export function comparisonData(structure?: QuestionStructure | null): ComparisonStructure | undefined {
  return structure && 'programs' in structure ? structure : undefined;
}

export function restoreComparison(value: unknown): ComparisonAnswer | null {
  if (!value || typeof value !== 'object' || !('program' in value) || !('input' in value)) return null;
  const program = value.program === 'A' || value.program === 'B' ? value.program : null;
  const input = typeof value.input === 'number' && Number.isSafeInteger(value.input) ? value.input : null;
  return { program, input };
}

export function completeComparison(structure: QuestionStructure | null | undefined, draft: unknown): boolean {
  const data = comparisonData(structure), answer = restoreComparison(draft);
  return !!(data && answer?.program && answer.input !== null && answer.input >= data.min && answer.input <= data.max);
}

export function programText(expression: string): string {
  return 'def solve(x):\n    return ' + expression;
}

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
