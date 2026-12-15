<template>
  <section v-if="outputs" class="comparison-result" aria-label="运行对比结果">
    <strong>{{ differentOutputs(outputs) ? "两段程序的返回值不同" : "两段程序的返回值相同，这个输入不能作为反例" }}</strong>
    <div class="comparison-outputs">
      <div v-for="key in keys" :key="key">
        <small>程序 {{ key }} 返回</small>
        <pre><code>{{ displayReturn(outputs[key]) }}</code></pre>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { differentOutputs, displayReturn, restoreComparison } from "../../../../shared/structuredQuestions";
const props = defineProps<{ answer: unknown }>();
const keys = ["A", "B"] as const;
const outputs = computed(() => {
  const answer = restoreComparison(props.answer);
  return answer && answer.A !== undefined && answer.B !== undefined ? { A: answer.A, B: answer.B } : null;
});
</script>

<style scoped>
.comparison-result { display: grid; gap: 8px; min-width: 0; margin: 10px 0; }
.comparison-outputs { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: 10px; }
.comparison-outputs > div { padding: 10px; background: var(--game-paper-raised); border: 1px solid var(--game-line); border-radius: 8px; min-width: 0; }
.comparison-outputs pre { margin: 4px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 9rem; overflow-y: auto; }
</style>
