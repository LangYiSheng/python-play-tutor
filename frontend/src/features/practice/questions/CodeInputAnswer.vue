<template>
  <fieldset v-if="data" class="question-options input-task" :disabled="disabled" :aria-labelledby="headingId">
    <div class="input-target">
      <strong>{{ goalLabels[data.goal.type] }}</strong>
      <span>{{ goalText(data.goal) }}</span>
    </div>
    <pre><code>{{ [data.setup, data.code].filter(Boolean).join("\n") }}</code></pre>
    <label class="input-value">
      <code>{{ data.parameter }} =</code>
      <input :value="raw" maxlength="1024" type="text" autocomplete="off" spellcheck="false"
        :placeholder="'格式示例 ' + inputExamples[data.input.type]" aria-label="你的输入"
        :aria-invalid="invalid" :aria-describedby="headingId + '-input'" @input="setInput" />
    </label>
    <small :id="headingId + '-input'">{{ inputHint(data.input) }}。</small>
    <span v-if="invalid" role="alert">请按指定的格式和范围输入数据，无需填写 Python 代码。</span>
  </fieldset>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { displayProbe, goalLabels, goalText, inputExamples, inputHint, parseProbe, restoreInput } from "../../../../../shared/structuredQuestions";
import type { AnswerValue } from "../../../../../shared/questions";
import type { Question } from "../../../shared/types";
const props = defineProps<{ question: Question; answer: AnswerValue; disabled: boolean; headingId: string }>();
const emit = defineEmits<{ "update:answer": [answer: AnswerValue] }>();
const data = computed(() => props.question.structure && "goal" in props.question.structure ? props.question.structure : null);
const raw = computed(() => {
  const saved = restoreInput(props.answer);
  if (!saved || !data.value) return "";
  return "text" in saved && saved.text !== undefined ? saved.text : displayProbe(saved.input, data.value.input);
});
const invalid = computed(() => !!raw.value && !!data.value && parseProbe(raw.value, data.value.input) === null);
function setInput(event: Event) {
  if (props.disabled || !data.value) return;
  const text = (event.target as HTMLInputElement).value;
  emit("update:answer", { text, input: parseProbe(text, data.value.input) });
}
</script>

<style scoped>
.input-task { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
.input-target, .input-task label.input-value { flex-direction: row; display: flex; gap: 10px; flex-wrap: wrap; align-items: baseline; }
.input-target { color: var(--game-forest); }
.input-target strong { flex-shrink: 0; }
.input-target span { overflow-wrap: anywhere; }
.input-task pre { margin: 0; padding: 14px 16px; background: var(--game-paper-raised); border: 1px solid var(--game-line);
  border-radius: 10px; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }
.input-task code, .input-task input { font: .9375rem/1.65 "JetBrains Mono", Consolas, monospace; }
.input-value input { flex: 1 1 10rem; max-width: 22rem; min-width: 0; }
.input-task small { color: var(--game-muted); }
.input-task [role="alert"] { color: var(--game-danger, #983b2c); }
</style>
