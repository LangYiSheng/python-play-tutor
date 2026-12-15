<template>
  <fieldset v-if="data" class="question-options compare-answer" :disabled="disabled" :aria-labelledby="headingId">
    <p class="question-answer-hint">选出符合要求的程序，再找一个能让两个返回值不同的整数。</p>
    <div class="programs">
      <label v-for="key in keys" :key="key" class="answer-option program">
        <span>
          <input type="radio" :name="'program-' + headingId" :value="key" :checked="draft.program === key"
            @change="change({ program: key })" />
          程序 {{ key }}
        </span>
        <pre><code>{{ programText(data.programs[key]) }}</code></pre>
      </label>
    </div>
    <label class="counterexample">
      反例 x
      <input type="number" :value="draft.input" step="1" :min="data.min" :max="data.max"
        :aria-invalid="outside || invalid" @input="setInput" />
      <small>整数范围 {{ data.min }} 至 {{ data.max }}（含两端）</small>
    </label>
    <span v-if="invalid" role="alert">请输入整数。</span>
    <span v-else-if="outside" role="alert">反例必须在题目给出的范围内。</span>
  </fieldset>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import type { AnswerValue } from "../../../../../shared/questions";
import { comparisonData, programText, restoreComparison, type ComparisonAnswer } from "../../../../../shared/structuredQuestions";
import type { Question } from "../../../shared/types";
const props = defineProps<{ question: Question; answer: AnswerValue; disabled: boolean; headingId: string }>();
const emit = defineEmits<{ "update:answer": [answer: AnswerValue] }>();
const keys = ["A", "B"] as const;
const invalid = ref(false);
const data = computed(() => comparisonData(props.question.structure));
const draft = computed(() => restoreComparison(props.answer) ?? { program: null, input: null });
const outside = computed(() => {
  const x = draft.value.input;
  return x !== null && data.value && (x < data.value.min || x > data.value.max);
});
function change(update: Partial<ComparisonAnswer>) {
  if (!props.disabled) emit("update:answer", { ...draft.value, ...update });
}
function setInput(event: Event) {
  const field = event.target as HTMLInputElement;
  const input = field.valueAsNumber;
  invalid.value = field.validity.badInput || (field.value !== "" && !Number.isSafeInteger(input));
  change({ input: Number.isSafeInteger(input) ? input : null });
}
</script>
<style scoped>
.compare-answer { min-width: 0; }
.programs { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); gap: 10px; }
.game-workspace .learning-layout .answer-option.program { display: flex; flex-direction: column; align-items: stretch; gap: 8px; min-width: 0; }
.program span, .compare-answer label.counterexample {
  display: flex; align-items: center; gap: 8px; flex-flow: row wrap; text-align: left; justify-content: flex-start;
}
.program pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.program code { font: .9375rem/1.65 "JetBrains Mono", Consolas, monospace; }
.counterexample input { max-width: 8rem; min-width: 0; }
.counterexample small { color: var(--game-muted); font-size: .875rem; }
.compare-answer [role="alert"] { color: var(--game-danger, #983b2c); }
</style>
