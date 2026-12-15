import { api, errorMessage, scoped } from "@/lib/api";
import { createComparisonRunner } from "../../../../shared/pythonRunner";
import {
  differentOutputs, displayReturn, validProbe, type ComparisonOutputs, type ComparisonStructure,
} from "../../../../shared/structuredQuestions";
import type { ComparisonKey } from "./code-compare";

interface Example {
  id: string;
  fingerprint: string;
  structure: ComparisonStructure;
  answer: ComparisonKey;
}

interface VerificationResult {
  verified_ids: string[];
  errors: { id: string; detail: string }[];
}

async function runExample({ structure, answer }: Example, signal: AbortSignal) {
  const input = answer?.example?.input;
  if (!validProbe(input, structure.input)) throw new Error("请检查示例输入的格式和范围");
  const runner = createComparisonRunner(structure.programs, structure.input.type);
  try {
    const outputs = await runner.run(input, signal);
    if (!differentOutputs(outputs)) {
      throw new Error("两段程序都返回 " + displayReturn(outputs.A).slice(0, 80) + "，请更换示例输入。");
    }
    return outputs;
  } finally {
    runner.dispose();
  }
}

// Fetch only missing examples. A stale list may include drafts another reviewer
// already verified. Require an explicit server acknowledgement in either case.
export async function verifyDraftExamples(
  courseId: number, ids: string[], signal: AbortSignal, onRun?: (index: number) => void,
) {
  const errors = new Map<string, string>();
  if (!ids.length) return errors;
  const path = scoped("/teacher/questions/comparison-examples", courseId);
  const verified = new Set<string>();
  function record(result: VerificationResult) {
    for (const id of result.verified_ids) verified.add(id);
    for (const { id, detail } of result.errors) errors.set(id, detail);
  }
  try {
    const examples = await api.post<VerificationResult & { items: Example[] }>(path, { question_ids: ids }, signal);
    record(examples);
    const byId = new Map(examples.items.map(example => [example.id, example]));
    const items: ({ id: string; fingerprint: string } & ComparisonOutputs)[] = [];
    for (const [index, id] of ids.entries()) {
      signal.throwIfAborted();
      const example = byId.get(id);
      if (!example || verified.has(id) || errors.has(id)) continue;
      try {
        onRun?.(index + 1);
        const outputs = await runExample(example, signal);
        items.push({ id, fingerprint: example.fingerprint, ...outputs });
      } catch (cause) {
        signal.throwIfAborted();
        errors.set(id, errorMessage(cause));
      }
    }
    signal.throwIfAborted();
    if (items.length) record(await api.post<VerificationResult>(path + "/verify", { items }, signal));
  } catch (cause) {
    signal.throwIfAborted();
    for (const id of ids) if (!verified.has(id) && !errors.has(id)) errors.set(id, errorMessage(cause));
  }
  for (const id of ids) {
    if (!verified.has(id) && !errors.has(id)) errors.set(id, "未收到验证结果，请刷新后重试");
  }
  return errors;
}
