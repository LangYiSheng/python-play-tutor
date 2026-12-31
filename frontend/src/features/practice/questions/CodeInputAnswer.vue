<template>
  <fieldset v-if="data" class="question-options input-task" :disabled="disabled" :aria-labelledby="headingId">
    <div class="input-target">
      <strong>{{ goalLabels[data.goal.type] }}</strong>
      <span>{{ goalText(data.goal) }}</span>
    </div>
    <pre><PythonCode :code='[data.setup, data.code].filter(Boolean).join("\n")' /></pre>
    <ProbeField :raw="raw" :spec="data.input" :parameter="data.parameter"
      :heading-id="headingId" :disabled="disabled" @change="$emit('update:answer', $event)" />
  </fieldset>
</template>

<script setup lang="ts">
import ProbeField from "./ProbeField.vue";
import PythonCode from "../PythonCode.vue";
import { computed } from "vue";
import { displayProbe, goalLabels, goalText, restoreInput } from "../../../../../shared/structuredQuestions";
import type { AnswerValue } from "../../../../../shared/questions";
import type { Question } from "../../../shared/types";
const props = defineProps<{ question: Question; answer: AnswerValue; disabled: boolean; headingId: string }>();
defineEmits<{ "update:answer": [answer: AnswerValue] }>();
const data = computed(() => props.question.structure && "goal" in props.question.structure ? props.question.structure : null);
const raw = computed(() => {
  const saved = restoreInput(props.answer);
  if (!saved || !data.value) return "";
  return "text" in saved && saved.text !== undefined ? saved.text : displayProbe(saved.input, data.value.input);
});
</script>

<style scoped>
.input-task { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 7px; }
.input-target { flex-direction: row; display: flex; gap: 10px; flex-wrap: wrap; align-items: baseline; color: var(--game-forest); }
.input-target strong { flex-shrink: 0; }
.input-target span { overflow-wrap: anywhere; }
.input-task pre { margin: 0; padding: 14px 16px; background: var(--game-paper-raised); border: 1px solid var(--game-line);
  border-radius: 10px; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }
.input-task pre code { font: .9375rem/1.65 "JetBrains Mono", Consolas, monospace; }
</style>
