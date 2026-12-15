<template>
  <fieldset class="order-answer" :disabled="disabled" :aria-labelledby="headingId">
    <p class="question-answer-hint">按执行顺序排列全部代码块。拖动或用上下按钮调整，保留原有缩进。</p>
    <ol @dragend="clearDrag">
      <li
        v-for="(block, index) in ordered"
        :key="block.id"
        :class="{ 'drop-target': target === index }"
        :draggable="!disabled"
        @dragstart="startDrag($event, index)"
        @dragover.prevent="target = origin === null ? null : index"
        @dragleave="target = null"
        @drop.prevent="drop(index)"
      >
        <span class="position">{{ index + 1 }}</span>
        <pre><code>{{ block.code }}</code></pre>
        <div v-if="!disabled" class="order-controls">
          <button
            v-for="step in steps" :key="step" type="button" class="town-secondary"
            :disabled="!ordered[index + step]"
            :aria-label="(step < 0 ? '上移' : '下移') + '第 ' + (index + 1) + ' 个代码块'"
            @click="shift(index, index + step, $event)"
          >
            <GameIcon :name="step < 0 ? 'arrowUp' : 'arrowDown'" />
          </button>
        </div>
      </li>
    </ol>
    <span class="order-status" aria-live="polite">{{ notice }}</span>
  </fieldset>
</template>
<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import type { AnswerValue } from "../../../../../shared/questions";
import { completeOrder, moveBlock, orderBlocks, restoreOrder } from "../../../../../shared/structuredQuestions";
import type { Question } from "../../../shared/types";
import GameIcon from "../../../shared/GameIcon.vue";

const props = defineProps<{ question: Question; answer: AnswerValue; disabled: boolean; headingId: string }>();
const emit = defineEmits<{ "update:answer": [answer: AnswerValue] }>();
const steps = [-1, 1];
const origin = ref<number | null>(null), target = ref<number | null>(null), notice = ref("");
const ordered = computed(() => {
  const blocks = orderBlocks(props.question.structure);
  const draft = restoreOrder(props.answer);
  if (!draft || !completeOrder(blocks, draft)) return blocks;
  return draft.order.map(id => blocks.find(block => block.id === id)!);
});
function startDrag(event: DragEvent, index: number) {
  if (props.disabled) return;
  origin.value = index;
  event.dataTransfer?.setData("text/plain", String(index));
}
function clearDrag() { origin.value = null; target.value = null; }
function drop(index: number) {
  if (origin.value !== null) shift(origin.value, index);
  clearDrag();
}
function shift(from: number, to: number, event?: MouseEvent) {
  if (props.disabled || !ordered.value[to] || from === to) return;
  const control = event?.currentTarget as HTMLButtonElement | undefined;
  const ids = ordered.value.map(b => b.id);
  emit("update:answer", { order: moveBlock(ids, from, to) });
  notice.value = "第 " + (from + 1) + " 个代码块已移至第 " + (to + 1) + " 位";
  if (control) void nextTick(() => {
    const next = control.disabled ? control.parentElement?.querySelector<HTMLButtonElement>("button:enabled") : control;
    next?.focus({ preventScroll: true });
  });
}
</script>
<style scoped>
.order-answer { min-width: 0; padding: 0; margin: 0; border: 0; }
.order-answer ol { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.order-answer li { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 6px 8px; border: 1px solid var(--game-line); background: var(--game-paper-raised); border-radius: var(--game-control-radius); }
.order-answer li[draggable=true] { cursor: grab; }
.order-answer .drop-target { border-color: var(--game-forest); box-shadow: inset 3px 0 var(--game-forest); }
.order-answer .position { color: var(--game-muted); min-width: 1.5em; text-align: center; font-variant-numeric: tabular-nums; }
.order-answer pre { margin: 0; min-width: 0; flex: 1; white-space: pre-wrap; overflow-wrap: anywhere; }
.order-answer code { font: 0.9375rem/1.6 "JetBrains Mono", Consolas, monospace; tab-size: 4; }
.order-controls { display: flex; gap: 4px; }
.order-controls button { padding: 0; width: var(--game-control-height, 2.125rem); min-height: var(--game-control-height, 2.125rem); }
.order-status { position: absolute; height: 1px; width: 1px; overflow: hidden; clip-path: inset(50%); }
@media (pointer: coarse) { .order-controls button { width: 44px; min-height: 44px; } }
@media (max-width: 520px) { .order-controls { flex-direction: column; } }
</style>
