/** Data exchanged with the isolated Python runner. Inputs are values, never source text. */
export type InputType = 'integer' | 'integer_list' | 'integer_pair' | 'string';
export interface ComparisonInput {
  type: InputType;
  min?: number;
  max?: number;
  min_length?: number;
  max_length?: number;
}
export type Probe = number | string | number[];
type Scalar = boolean | number | string | null;
export type ReturnValue = Scalar | Scalar[];
export interface ComparisonOutputs { A: ReturnValue; B: ReturnValue }

export function validProbe(input: unknown, spec: ComparisonInput): input is Probe {
  const inRange = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n)
    && n >= (spec.min ?? -10000) && n <= (spec.max ?? 10000);
  if (spec.type === 'integer') return inRange(input);
  if (spec.type === 'string') {
    if (typeof input !== 'string' || input.includes('\0') || /[\uD800-\uDFFF]/u.test(input)) return false;
    const length = Array.from(input).length;
    return length >= (spec.min_length ?? 0) && length <= (spec.max_length ?? 100);
  }
  return Array.isArray(input) && input.every(inRange) && (spec.type === 'integer_pair'
    ? input.length === 2
    : spec.type === 'integer_list' && input.length >= (spec.min_length ?? 0) && input.length <= (spec.max_length ?? 20));
}
