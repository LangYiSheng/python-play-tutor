import { ref, watch } from "vue";
import { createComparisonRunner, createStructuredRunner } from "./pythonRunner";
import {
  comparisonSelection, completeComparison, type ComparisonAnswer,
  isStructuredV2, needsStructuredRun, orderSelection, unknownStructure, type StructuredReceipt,
} from "../../../../shared/structuredQuestions";
import type { AnswerValue } from "../../../../shared/questions";
import type { Question } from "../../shared/types";

export type RunStructured = (signal?: AbortSignal) => Promise<ComparisonAnswer | StructuredReceipt>;

/** Changing a card or revision cancels its lease. No code runs until submit. */
export function useStructuredRun(props: {
  question: Question; answer: AnswerValue; readOnly: boolean; showSubmit: boolean; isAssessment: boolean; pendingMode?: "submit";
}) {
  const running = ref(false);
  const progress = ref("");
  let legacy: ReturnType<typeof createComparisonRunner> | undefined;
  let batch: ReturnType<typeof createStructuredRunner> | undefined;
  let active: AbortController | undefined;
  function stop() { active?.abort(); }

  watch([() => needsStructuredRun(props.question) && !props.isAssessment && !props.readOnly && props.showSubmit && !props.pendingMode
    ? props.question : undefined, () => props.question.content_revision], ([question], _, onCleanup) => {
    const structure = question?.structure;
    if (!structure || unknownStructure(structure)) return;
    if (isStructuredV2(structure)) batch = createStructuredRunner(structure);
    else if ('programs' in structure) legacy = createComparisonRunner(structure.programs, structure.input.type);
    onCleanup(() => {
      stop();
      legacy?.dispose();
      batch?.dispose();
      legacy = undefined;
      batch = undefined;
    });
  }, { immediate: true });

  const run: RunStructured = async (signal) => {
    const { structure, content_revision } = props.question;
    if (running.value || signal?.aborted) throw new Error("本次运行已取消");
    const controller = new AbortController();
    active = controller;
    signal?.addEventListener("abort", stop, { once: true });
    running.value = true;
    try {
      if (isStructuredV2(structure)) {
        const selection = 'blocks' in structure ? orderSelection(structure, props.answer)
          : completeComparison(structure, props.answer) && comparisonSelection(props.answer);
        if (!batch || !selection || !content_revision) throw new Error("题目内容或作答无效，请刷新");
        const receipt = await batch.run(content_revision, selection, controller.signal, (index, total) => {
          progress.value = index + "/" + total;
        });
        controller.signal.throwIfAborted();
        if ('probe' in receipt && receipt.results.some((result, i) => {
          const expected = JSON.stringify(structure.tests[i]?.expected);
          return JSON.stringify(result.A) !== expected || JSON.stringify(result.B) !== expected;
        })) throw new Error("公开示例与题目要求不一致，请联系教师");
        if (new TextEncoder().encode(JSON.stringify(receipt)).length > 65536) throw new Error("运行结果过长，请联系教师");
        return receipt;
      }
      const selection = comparisonSelection(props.answer);
      if (!legacy || !selection || !completeComparison(structure, props.answer)) throw new Error("请先选择程序并填写有效输入");
      const output = await legacy.run(selection.input, controller.signal);
      controller.signal.throwIfAborted();
      return { ...selection, A: output.A, B: output.B };
    } catch (cause) {
      if (controller.signal.aborted) throw new Error("已停止运行，本题未提交。");
      const message = cause instanceof Error ? cause.message : "运行失败";
      throw new Error(message + "。本题未提交，可重试。");
    } finally {
      signal?.removeEventListener("abort", stop);
      running.value = false;
      progress.value = "";
      active = undefined;
    }
  };
  return { running, progress, stop, run };
}
