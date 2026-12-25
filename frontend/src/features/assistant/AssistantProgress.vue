<script setup lang="ts">
import { computed, ref, watch } from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import type { Step } from "./conversation";
const props = defineProps<{ steps: Step[]; live: boolean }>();
const open = ref<boolean>();
const show = computed(() => open.value ?? props.live);
const count = computed(() => props.steps.filter((step) => step.phase === "tool").length);
watch(
  () => props.live,
  () => (open.value = undefined),
);
</script>
<template>
  <div class="trace" :class="{ live }">
    <button class="trace-label" :aria-expanded="show" @click="open = !show">
      <GameIcon :name="live ? 'spinner' : 'book'" />
      <span>{{ live ? steps.at(-1)?.text : "回答过程" }}</span>
      <small v-if="count">{{ count }} 次工具调用</small>
      <GameIcon :name="show ? 'chevronDown' : 'chevron'" />
    </button>
    <ol v-if="show" class="steps">
      <li v-for="(step, i) of steps" :key="i" :class="{ note: !step.name, doing: live && i === steps.length - 1 }">
        <GameIcon :name="step.name ? 'search' : 'journal'" />
        <span :title="step.name">{{ step.text }}</span>
      </li>
    </ol>
  </div>
</template>
