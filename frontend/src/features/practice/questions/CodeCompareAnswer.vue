<template>
  <fieldset v-if="data" class="question-options compare-answer" :disabled="disabled" :aria-labelledby="headingId">
    <p class="question-answer-hint">选出符合题意的程序，再构造一个输入，使两段程序的返回值或类型不同。</p>
    <div class="programs">
      <label v-for="key in keys" :key="key" class="answer-option program">
        <span>
          <input type="radio" :name="'program-' + headingId" :value="key" :checked="draft.program === key"
            :aria-label="'程序 ' + key" @change="change({ program: key })" />
          程序 {{ key }}
        </span>
        <pre><code>{{ data.programs[key] }}</code></pre>
      </label>
    </div>
    <label class="counterexample">
      <strong>反例输入</strong>
      <input :value="raw" type="text" maxlength="1024" autocomplete="off" spellcheck="false"
        :placeholder="'格式示例 ' + inputExamples[data.input.type]" aria-label="反例输入"
        :aria-invalid="invalid" :aria-describedby="headingId + '-input'" @input="setInput" />
    </label>
    <small :id="headingId + '-input'">{{ inputHint(data.input) }}。{{ disabled ? "" : "运行即提交，本题只有一次作答机会。" }}</small>
    <span v-if="invalid" role="alert">请按上面的格式和范围填写，不能输入 Python 代码。</span>
  </fieldset>
</template>
<script setup lang="ts">
import { computed } from "vue";
import type { AnswerValue } from "../../../../../shared/questions";
import { comparisonData, displayProbe, inputExamples, inputHint, parseProbe, restoreComparison, type ComparisonAnswer } from "../../../../../shared/structuredQuestions";
import type { Question } from "../../../shared/types";
const props = defineProps<{ question: Question; answer: AnswerValue; disabled: boolean; headingId: string }>();
const emit = defineEmits<{ "update:answer": [answer: AnswerValue] }>();
const keys = ["A", "B"] as const;
const data = computed(() => comparisonData(props.question.structure));
const draft = computed<ComparisonAnswer>(() => restoreComparison(props.answer) ?? { program: null, input: null });
const raw = computed(() => draft.value.text ?? (data.value ? displayProbe(draft.value.input, data.value.input) : ""));
const invalid = computed(() => !!raw.value && data.value && parseProbe(raw.value, data.value.input) === null);
function change(update: Partial<ComparisonAnswer>) {
  if (!props.disabled) emit("update:answer", { ...draft.value, ...update });
}
function setInput(event: Event) {
  if (!data.value) return;
  const text = (event.target as HTMLInputElement).value;
  change({ text, input: parseProbe(text, data.value.input) });
}
</script>
<style scoped>
.compare-answer { min-width: 0; }
.programs { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); gap: 10px; }
.game-workspace .learning-layout .answer-option.program { display: flex; flex-direction: column; align-items: stretch; gap: 8px; min-width: 0; }
.program span, .compare-answer label.counterexample {
  display: flex; align-items: center; gap: 8px; flex-flow: row wrap; text-align: left; justify-content: flex-start;
}
.program pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }
.program code, .counterexample input { font: .9375rem/1.6 "JetBrains Mono", Consolas, monospace; }
.counterexample input { width: min(100%, 24rem); min-width: 0; }
.compare-answer small { color: var(--game-muted); font-size: .875rem; }
.compare-answer [role="alert"] { color: var(--game-danger, #983b2c); }
</style>
