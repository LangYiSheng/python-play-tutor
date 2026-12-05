<template>
  <div class="toast-layer" role="status" aria-live="polite">
    <p
      v-for="item in notices"
      :key="item.id"
      :class="{ 'is-star-notice': isStarNotice(item.text) }"
    >
      {{ item.text }}
    </p>
  </div>
  <StarUpCelebration />
</template>
<script setup lang="ts">
import { notices } from "./api";
import StarUpCelebration from "./StarUpCelebration.vue";

function isStarNotice(text: string): boolean {
  return text.includes("升星") || text.includes("★");
}
</script>
