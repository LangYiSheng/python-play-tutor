import { ref, watch } from "vue";
import { createComparisonRunner } from "./pythonRunner";
import { comparisonData, comparisonSelection, completeComparison, type ComparisonAnswer } from "../../../../shared/structuredQuestions";
import type { AnswerValue } from "../../../../shared/questions";
import type { Question } from "../../shared/types";

export type RunComparison = (signal?: AbortSignal) => Promise<ComparisonAnswer>;

/** A mounted card owns its prewarm and cancels it on navigation. No code runs until submit. */
export function useComparisonRun(props: {
  question: Question; answer: AnswerValue; readOnly: boolean; showSubmit: boolean; isAssessment: boolean; pendingMode?: "submit";
}) {
  const running = ref(false);
  let runner: ReturnType<typeof createComparisonRunner> | undefined;
  let active: AbortController | undefined;
  function stop() { active?.abort(); }

  watch(() => props.question.kind === "code_compare" && !props.isAssessment && !props.readOnly && props.showSubmit && !props.pendingMode
    ? comparisonData(props.question.structure) : undefined, (structure, _, onCleanup) => {
    if (!structure) return;
    runner = createComparisonRunner(structure.programs, structure.input.type);
    onCleanup(() => {
      stop();
      runner?.dispose();
      runner = undefined;
    });
  }, { immediate: true });

  const run: RunComparison = async (signal) => {
    const selection = comparisonSelection(props.answer);
    if (!runner || !selection || !completeComparison(props.question.structure, selection)) throw new Error("请先选择程序并填写有效输入");
    if (running.value || signal?.aborted) throw new Error("本次运行已取消");
    const controller = new AbortController();
    active = controller;
    signal?.addEventListener("abort", stop, { once: true });
    running.value = true;
    try {
      const output = await runner.run(selection.input, controller.signal);
      controller.signal.throwIfAborted();
      return { ...selection, A: output.A, B: output.B };
    } catch (cause) {
      if (controller.signal.aborted) throw new Error("已停止运行，本题未提交。");
      const message = cause instanceof Error ? cause.message : "运行失败";
      throw new Error(message + "。本题未提交，可修改输入后重试。");
    } finally {
      signal?.removeEventListener("abort", stop);
      running.value = false;
      active = undefined;
    }
  };
  return { running, stop, run };
}
