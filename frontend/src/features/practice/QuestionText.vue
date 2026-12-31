<template>
  <!-- Only HTML produced by the restricted question renderer. -->
  <!-- eslint-disable-next-line vue/no-v-html -->
  <span v-if="inline" class="question-rich" v-html="markup" />
  <!-- eslint-disable-next-line vue/no-v-html -->
  <div v-else class="question-rich" v-html="markup" />
</template>

<script setup lang="ts">
import { computed } from "vue";
import { renderQuestionText } from "./questionText";
import "./questionText.css";

const props = defineProps<{ text: string; inline?: boolean; choice?: boolean }>();
const markup = computed(() => renderQuestionText(props.text, props.inline, props.choice));
</script>
