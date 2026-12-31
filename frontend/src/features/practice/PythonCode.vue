<template>
  <!-- The highlighter escapes every part of the source, including comments and strings. -->
  <!-- eslint-disable-next-line vue/no-v-html -->
  <code class="question-python" v-html="html" />
</template>
<script setup lang="ts">
import { computed } from "vue";
import { highlightPython } from "./questionText";

const props = defineProps<{ code: string }>();
const html = computed(() => highlightPython(props.code));
</script>
