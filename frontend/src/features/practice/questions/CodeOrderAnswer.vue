<template>
  <fieldset class="order-answer" :disabled="disabled" :aria-labelledby="headingId"
    :data-escape-layer="armed || picked !== null ? 'true' : undefined">
    <p class="question-answer-hint">
      {{ disabled ? "已提交的代码顺序" : canIndent ? "上下拖动换行，左右拖动调缩进。斜拖可以同时调整，也可以用方向键。每级 4 个空格。" : "把代码块拖到留出的空位，或用上下按钮调整。缩进随代码块一起移动。" }}
    </p>
    <div v-if="setup" class="order-fixed" role="group" aria-label="第 0 块，已锁定的起始代码">
      <div class="order-content">
        <GameIcon v-if="!disabled" name="lock" class="fixed-lock" />
        <span class="position">0</span>
        <PythonCode :code="setup" />
      </div>
      <GameIcon v-if="disabled" name="lock" class="fixed-lock" />
    </div>
    <PythonCode v-else-if="signature" class="order-signature" :code="signature" />
    <div ref="stack" class="order-stack" :class="{ 'is-dragging': preview }">
      <ol>
        <li
          v-for="(block, index) in ordered"
          :key="block.id"
          draggable="false"
          :class="{
            'is-picked': picked === index && !preview,
            'is-source': preview?.from === index,
            'has-gap': preview?.from === index && preview.to !== index,
          }"
          :style="rowStyle(index)"
        >
          <component
            :is="disabled ? 'div' : 'button'"
            class="order-grab order-content"
            :type="disabled ? undefined : 'button'"
            :aria-pressed="disabled ? undefined : picked === index"
            :aria-label="disabled ? undefined : '第 ' + (index + 1) + ' 个代码块，' + block.code + (canIndent ? '，缩进 ' + depth(block.id) + ' 级，上下移动，左右调整缩进' : '，可用上下方向键移动')"
            @pointerdown="!disabled && begin($event, index)"
            @keydown="keyMove(index, $event)"
            @click="activate(index, $event)"
          >
            <span v-if="!disabled" class="order-grip" aria-hidden="true"></span>
            <span class="position">{{ index + 1 }}</span>
            <PythonCode :class="{ indented: canIndent }" :style="canIndent ? { '--depth': depth(block.id) } : undefined" :code="block.code" />
          </component>
          <div v-if="!disabled" class="order-controls">
            <button
              v-for="step in steps" :key="step" type="button" class="town-secondary"
              :disabled="!ordered[index + step]"
              :aria-label="(step < 0 ? '上移' : '下移') + '第 ' + (index + 1) + ' 个代码块'"
              @click="shift(index, index + step, $event)"
            >
              <GameIcon :name="step < 0 ? 'arrowUp' : 'arrowDown'" />
            </button>
            <template v-if="canIndent">
              <button v-for="step in steps" :key="'indent'+step" type="button" class="town-secondary depth-control"
                :disabled="depth(block.id)+step < 0 || depth(block.id)+step > maxOrderDepth"
                :title="(step < 0 ? '减少缩进' : '增加缩进') + ' · 当前 ' + depth(block.id) + ' 级'"
                :aria-label="(step < 0 ? '减少' : '增加') + '第 ' + (index + 1) + ' 块缩进'"
                @click="indent(index, step, $event)">
                <GameIcon :name="step < 0 ? 'arrowLeft' : 'arrowRight'" />
              </button>
            </template>
          </div>
        </li>
      </ol>
      <div v-if="preview && canIndent" class="plane-preview" :class="{outside:preview.outside}"
        :style="{top:preview.gapTop+'px',height:preview.height+'px'}" aria-hidden="true">
        <span class="position">{{ preview.to+1 }}</span>
        <PythonCode class="indented" :style="{'--depth':preview.depth}" :code="firstLine" />
        <strong>{{ preview.outside ? '松手取消' : '缩进 '+preview.depth+' 级' }}</strong>
      </div>
      <template v-else-if="preview">
        <div v-if="preview.to !== preview.from" class="order-gap" aria-hidden="true"
          :style="{ top: preview.gapTop + 'px', height: preview.height + 'px' }">
          放入第 {{ preview.to + 1 }} 位
        </div>
        <div class="order-ghost" aria-hidden="true" :style="{ top: preview.ghostTop + 'px' }">
          {{ preview.outside ? "松手取消" : "第 " + (preview.from + 1) + " 块 · " + firstLine }}
        </div>
      </template>
    </div>
    <span class="order-status" :class="{ 'is-picking': picked !== null }" aria-live="polite">{{ status }}</span>
  </fieldset>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { AnswerValue } from "../../../../../shared/questions";
import { completeOrder, isStructuredV2, maxOrderDepth, moveBlock, orderBlocks, restoreOrder, orderSelection } from "../../../../../shared/structuredQuestions";
import type { Question } from "../../../shared/types";
import GameIcon from "../../../shared/GameIcon.vue";
import PythonCode from "../PythonCode.vue";
import { useOrderDrag } from "./useOrderDrag";

const props = defineProps<{ question: Question; answer: AnswerValue; disabled: boolean; headingId: string }>();
const emit = defineEmits<{ "update:answer": [answer: AnswerValue]; dragging: [active: boolean] }>();
const steps = [-1, 1];
const stack = ref<HTMLElement>();
const picked = ref<number | null>(null);
const notice = ref("");
const setup = computed(() => {
  const data = props.question.structure;
  return isStructuredV2(data) && "blocks" in data && data.layout === "body" ? data.setup : undefined;
});
const signature = computed(() => {
  if (setup.value !== undefined) return "";
  const data = props.question.structure;
  return isStructuredV2(data) && "blocks" in data && data.layout === "body" ? `def solve(${data.parameter}):` : "";
});
const selection = computed(() => {
  const data = props.question.structure;
  return isStructuredV2(data) && 'blocks' in data ? orderSelection(data, props.answer) : restoreOrder(props.answer);
});
const canIndent = computed(() => {
  const data = props.question.structure;
  return isStructuredV2(data) && 'blocks' in data && data.can_indent === true;
});
const depth = (id: string) => selection.value?.indents?.[id] ?? 0;
const ordered = computed(() => {
  const blocks = orderBlocks(props.question.structure);
  const draft = selection.value;
  if (!draft || !completeOrder(blocks, draft, true)) return blocks;
  return draft.order.map(id => blocks.find(block => block.id === id)!);
});
const { preview, armed, begin, cancel } = useOrderDrag(stack,
  (from, to, level) => shift(from, to, undefined, level), select,
  index => canIndent.value ? depth(ordered.value[index]!.id) : undefined);
watch(armed, active => emit("dragging", active), { flush: "sync" });
const firstLine = computed(() => ordered.value[preview.value?.from ?? 0]?.code.trim().split("\n", 1)[0] ?? "");
const status = computed(() => {
  const drag = preview.value;
  if (drag && !drag.outside && drag.depth !== undefined) return `第 ${drag.to + 1} 行，缩进 ${drag.depth} 级`;
  if (drag) return drag.outside ? "松手取消" : drag.from === drag.to ? "保持原位" : "松手放到第 " + (drag.to + 1) + " 位";
  if (picked.value !== null) return "已选第 " + (picked.value + 1) + " 块。再点另一块移到该位置，点原块取消。";
  return notice.value;
});

function rowStyle(index: number) {
  const drag = preview.value;
  if (!drag) return;
  const { from, to, shift } = drag;
  if (index >= to && index < from) return { transform: "translateY(" + shift + "px)" };
  if (index > from && index <= to) return { transform: "translateY(" + -shift + "px)" };
}

function dismiss() {
  picked.value = null;
  cancel();
}
function escape(event: KeyboardEvent) {
  if (event.key !== "Escape" || (!armed.value && picked.value === null)) return;
  event.preventDefault();
  event.stopPropagation();
  dismiss();
  notice.value = "已取消移动";
}
onMounted(() => window.addEventListener("keydown", escape, true));
onBeforeUnmount(() => window.removeEventListener("keydown", escape, true));
watch([() => props.disabled, () => props.question.id, () => props.headingId, ordered], dismiss);
watch(() => Boolean(preview.value), moving => { if (moving) picked.value = null; });

function select(index: number) {
  if (props.disabled || armed.value) return;
  if (picked.value === null) picked.value = index;
  else if (picked.value === index) picked.value = null;
  else shift(picked.value, index);
}
function activate(index: number, event: MouseEvent) {
  // Pointer taps already arrive via pointerup. A keyboard/screen reader click has no pointer detail.
  if (event.detail === 0) select(index);
}
function keyMove(index: number, event: KeyboardEvent) {
  if (props.disabled || armed.value) return;
  if (canIndent.value && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault();
    event.stopPropagation();
    indent(index, event.key === 'ArrowLeft' ? -1 : 1, event);
    return;
  }
  const targets: Record<string, number> = {
    ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: ordered.value.length - 1,
  };
  const to = targets[event.key];
  if (to === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  shift(index, to, event);
}

function indent(index: number, step: number, event: MouseEvent | KeyboardEvent) {
  const level = depth(ordered.value[index]!.id) + step;
  if (level >= 0 && level <= maxOrderDepth) shift(index, index, event, level);
}
function shift(from: number, to: number, event?: MouseEvent | KeyboardEvent, level?: number) {
  const block = ordered.value[from];
  if (props.disabled || armed.value || !ordered.value[to] || !block) return;
  const targetDepth = level ?? depth(block.id);
  if (from === to && targetDepth === depth(block.id)) return;
  picked.value = null;
  const control = event?.currentTarget as HTMLButtonElement | undefined;
  const ids = ordered.value.map(b => b.id);
  const order = moveBlock(ids, from, to);
  emit("update:answer", canIndent.value ? {
    order, indents: Object.fromEntries(ids.map(id => [id, id === block.id ? targetDepth : depth(id)])),
  } : { order });
  notice.value = `第 ${from + 1} 个代码块已移至第 ${to + 1} 位` + (canIndent.value ? `，缩进 ${targetDepth} 级` : '');
  if (control) void nextTick(() => {
    const next = control.disabled ? control.parentElement?.querySelector<HTMLButtonElement>("button:enabled") : control;
    next?.focus({ preventScroll: true });
    next?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  });
}
</script>
<style scoped>
.order-answer {
  --order-mint: color-mix(in srgb, var(--game-forest) 9%, var(--game-paper-raised));
  position: relative;
  min-width: 0;
  padding: 0;
  margin: 0;
  border: 0;
}
.order-stack { position: relative; isolation: isolate; }
.order-answer ol { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.order-answer li, .order-answer .order-fixed {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 0 6px 0 0;
  border: 1px solid var(--game-line);
  background: var(--game-paper-raised);
  border-radius: var(--game-control-radius);
}
.order-answer .order-fixed {
  margin-bottom: 8px;
  background: var(--order-mint);
}
.order-answer .fixed-lock { flex: none; width: 14px; height: 14px; margin-inline: -2px; color: var(--game-muted); }
.order-answer .order-content {
  display: flex;
  flex: 1;
  align-self: stretch;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  min-width: 0;
  min-height: 46px;
  padding: 6px 0 6px 10px;
  color: var(--game-ink);
  background: transparent;
  border: none;
  text-align: left;
  font-weight: normal;
}
.order-answer button.order-grab {
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  cursor: grab;
}
.order-answer .order-grip {
  flex: none;
  width: 10px;
  height: 18px;
  background: radial-gradient(circle, var(--game-muted) 1.2px, transparent 1.5px) 0 0 / 5px 6px;
}
.order-answer .position { flex: none; color: var(--game-muted); font-size: .9375rem; min-width: 1.2rem; text-align: center; font-variant-numeric: tabular-nums; }
.order-answer code {
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: 0.9375rem/1.6 "JetBrains Mono", Consolas, monospace;
  tab-size: 4;
}
.order-answer .is-picked, .order-answer li:has(.order-grab:focus-visible) {
  border-color: var(--game-forest);
  background: var(--order-mint);
}
.order-answer .order-grab:focus-visible { outline: none; }
.order-stack.is-dragging button.order-grab { cursor: grabbing; }
.is-dragging li:not(.is-source) { transition: transform 130ms ease-out; }
.order-answer .is-source { border-style: dashed; opacity: .4; }
.order-answer .is-source.has-gap { opacity: 0; }
.order-gap, .order-ghost {
  box-sizing: border-box;
  position: absolute;
  pointer-events: none;
  background: var(--order-mint);
  color: var(--game-forest);
  border: 1px solid var(--game-forest);
  border-radius: var(--game-control-radius);
  font-size: .875rem;
}
.order-gap {
  display: flex;
  align-items: center;
  inset-inline: 0;
  padding-inline-start: clamp(8px, 13%, 140px);
  border-style: dashed;
}
.order-ghost {
  right: 8px;
  max-width: 48%;
  height: 32px;
  padding: 0 10px;
  white-space: nowrap;
  line-height: 30px;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: 0 4px 12px rgb(16 42 33 / 12%);
}
.order-controls { display: flex; flex: none; gap: 4px; }
.order-answer .indented { --step: 4ch; flex: 1; min-width: 0; padding-left: calc(var(--depth) * var(--step)); position: relative; }
.indented::before { content: ''; position: absolute; inset: 0 auto 0 0; width: calc(var(--depth) * var(--step)); background: repeating-linear-gradient(90deg, #b4bda9 0 1px, transparent 1px var(--step)); }
.plane-preview { position: absolute; inset-inline: 0; pointer-events: none; z-index: 2; display: flex; align-items: center; padding: 0 8px 0 28px; gap: 8px; background: #edf5e6; color: var(--game-forest); border: 1px dashed var(--game-forest); border-radius: 8px; overflow: hidden; }
.plane-preview.outside { background: var(--game-paper); border-color: var(--game-muted); }
.plane-preview strong { flex: none; padding: 4px 9px; background: var(--game-forest); border-radius: 6px; color: var(--game-paper); font-size: var(--game-caption-size); }
.order-answer .plane-preview code { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.order-controls button { padding: 0; width: var(--game-control-height, 2.125rem); min-height: var(--game-control-height, 2.125rem); }
.order-status.is-picking { display: block; margin-top: 6px; color: var(--game-forest); font-size: .875rem; }
.order-status:not(.is-picking) { position: absolute; height: 1px; width: 1px; overflow: hidden; clip-path: inset(50%); }
@media (pointer: coarse) { .order-controls button { width: 44px; min-height: 44px; } }
@media (max-width: 520px) {
  .order-answer .indented { --step: 1.3em; }
  .order-answer li:has(.indented) .order-controls { display: grid; grid-template-columns: repeat(2,auto); }
  .plane-preview { padding-left: 5px; gap: 4px; }
  .order-controls { flex-direction: column; gap: 0; }
  .order-answer .order-content { gap: 5px; padding-left: 6px; }
  .order-answer code { font-size: .875rem; }
}
@media (prefers-reduced-motion: reduce) { .is-dragging li:not(.is-source) { transition: none; } }
</style>
