<template>
  <section v-if="receipt" aria-label="输入运行结果" class="input-outcome">
    <span>你的输入 <code>{{ displayProbe(receipt.input, structure.input) }}</code></span>
    <span v-if="'actual' in receipt.observation">程序结果 <code>{{ displayReturn(receipt.observation.actual) }}</code></span>
    <span v-else>触发异常 <code>{{ receipt.observation.error_type }}</code></span>
    <span v-if="structure.goal.type === 'exception'">目标异常 <code>{{ structure.goal.error_type }}</code></span>
    <span v-else-if="feedback.input_expected !== undefined">
      {{ structure.goal.type === 'bug' ? "正确结果" : "目标结果" }} <code>{{ displayReturn(feedback.input_expected) }}</code>
    </span>
  </section>
</template>
<script setup lang="ts">
import { computed } from "vue";
import { displayProbe, displayReturn, isStructuredReceipt, type InputStructure } from "../../../../shared/structuredQuestions";
import type { StructuredFeedback } from "../../shared/types";
const props = defineProps<{ structure: InputStructure; answer: unknown; feedback: StructuredFeedback }>();
const receipt = computed(() => isStructuredReceipt(props.answer) && "observation" in props.answer ? props.answer : null);
</script>
<style scoped>
.input-outcome { display: flex; flex-wrap: wrap; gap: 8px 20px; margin-block: 12px; overflow-wrap: anywhere; }
.input-outcome code { font-weight: bold; }
</style>
