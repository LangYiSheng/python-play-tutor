<template>
  <label :class="comparison ? 'counterexample' : 'input-value'">
    <strong v-if="comparison">你的输入</strong>
    <code v-if="parameter">{{ parameter }} =</code>
    <input :value="raw" type="text" maxlength="1024" autocomplete="off" spellcheck="false"
      :placeholder="'格式示例 ' + example" aria-label="你的输入"
      :aria-invalid="!!error" :aria-describedby="description" @input="onInput" />
  </label>
  <small :id="headingId + '-input'" :role="error ? 'alert' : undefined">
    <template v-if="error">{{ error }}例如 <code>{{ parameter ? parameter + ' = ' : '' }}{{ example }}</code></template>
    <template v-else>{{ inputHint(spec) }}。</template>
  </small>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { displayProbe, inputHint, inspectProbe, parseProbe, type ComparisonInput, type Probe } from "../../../../../shared/structuredQuestions";

const props = defineProps<{
  raw: string; spec: ComparisonInput; parameter?: string; headingId: string;
  comparison?: boolean; disabled: boolean;
}>();
const emit = defineEmits<{ change: [value: { text: string; input: Probe | null }] }>();
const description = computed(() => (props.comparison && !props.disabled ? props.headingId + "-task " : "") + props.headingId + "-input");
const error = computed(() => props.raw && inspectProbe(props.raw, props.spec).error);
const example = computed(() => {
  const spec = props.spec;
  const clamp = (n: number) => Math.min(spec.max ?? 10000, Math.max(spec.min ?? -10000, n));
  const size = (n: number) => Math.min(spec.max_length ?? (spec.type === "string" ? 100 : 20), Math.max(spec.min_length ?? 0, n));
  if (spec.type === "string") {
    const count = size(6);
    return JSON.stringify("python".repeat(Math.ceil(count / 6)).slice(0, count));
  }
  if (spec.type === "integer") return String(clamp(0));
  const items = spec.type === "integer_pair" ? [3, 5] : Array.from({ length: size(3) }, (_, i) => 2 * (i + 1));
  return displayProbe(items.map(clamp), spec);
});

function onInput(event: Event) {
  if (props.disabled) return;
  const text = (event.target as HTMLInputElement).value;
  emit("change", { text, input: parseProbe(text, props.spec) });
}
</script>

<style scoped>
.question-options label { display: flex; align-items: center; gap: 8px; flex-flow: row wrap; justify-content: flex-start; }
input { min-width: 0; font: .9375rem/1.6 "JetBrains Mono", Consolas, monospace; }
.input-value input { flex: 1 1 10rem; max-width: 22rem; }
.counterexample input { width: min(100%, 24rem); }
small { color: var(--game-muted); font-size: .8125rem; line-height: 1.5; overflow-wrap: anywhere; }
small code { font: inherit; font-family: "JetBrains Mono", Consolas, monospace; }
small[role="alert"] { color: var(--game-danger, #983b2c); }
</style>
