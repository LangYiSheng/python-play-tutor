<template>
  <fieldset v-if="data" class="question-options compare-answer" :disabled="disabled" :aria-labelledby="headingId">
    <p v-if="!disabled" class="question-answer-hint">请选择符合题意的程序。</p>
    <div class="programs">
      <label v-for="key in keys" :key="key" class="answer-option program">
        <span>
          <input type="radio" :name="'program-' + headingId" :value="key" :checked="draft.program === key"
            :aria-label="'程序 ' + key" @change="change({ program: key })" />
          程序 {{ key }}
        </span>
        <pre><PythonCode :code='[data.setup, data.programs[key]].filter(Boolean).join("\n")' /></pre>
      </label>
    </div>
    <p v-if="!disabled" :id="headingId + '-task'" class="question-answer-hint">
      选好后，请输入一组数据，让程序 A 和程序 B 得到不同的结果。
    </p>
    <ProbeField :raw="raw" :spec="data.input" :parameter="data.parameter"
      :heading-id="headingId" :disabled="disabled" comparison @change="change" />
  </fieldset>
</template>
<script setup lang="ts">
import ProbeField from "./ProbeField.vue";
import PythonCode from "../PythonCode.vue";
import { computed } from "vue";
import type { AnswerValue } from "../../../../../shared/questions";
import { comparisonData, displayProbe, restoreComparison, type ComparisonAnswer } from "../../../../../shared/structuredQuestions";
import type { Question } from "../../../shared/types";
const props = defineProps<{ question: Question; answer: AnswerValue; disabled: boolean; headingId: string }>();
const emit = defineEmits<{ "update:answer": [answer: AnswerValue] }>();
const keys = ["A", "B"] as const;
const data = computed(() => comparisonData(props.question.structure));
const draft = computed<ComparisonAnswer>(() => restoreComparison(props.answer) ?? { program: null, input: null });
const raw = computed(() => draft.value.text ?? (data.value ? displayProbe(draft.value.input, data.value.input) : ""));
function change(update: Partial<ComparisonAnswer>) {
  if (!props.disabled) emit("update:answer", { ...draft.value, ...update });
}
</script>
<style scoped>
.compare-answer { min-width: 0; }
.programs { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); gap: 10px; margin-bottom: .9rem; }
.game-workspace .learning-layout .answer-option.program { display: flex; flex-direction: column; align-items: stretch; gap: 8px; min-width: 0; }
.program > span {
  display: flex; align-items: center; gap: 8px; flex-flow: row wrap; text-align: left; justify-content: flex-start;
}
.program pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }
.program code { font: .9375rem/1.6 "JetBrains Mono", Consolas, monospace; }
</style>
