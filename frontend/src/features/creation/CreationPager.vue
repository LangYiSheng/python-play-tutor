<template>
  <div v-if="total > size" class="pager cr-row">
    <button class="cr-icon" :disabled="page <= 1" @click="emit('update:page', page - 1)">上一页</button>
    <small>{{ page }} / {{ Math.ceil(total / size) }}</small>
    <button class="cr-icon" :disabled="page * size >= total" @click="emit('update:page', page + 1)">
      下一页
    </button>
  </div>
</template>
<script setup lang="ts">
defineProps<{ page: number; total: number; size: number }>();
const emit = defineEmits<{ "update:page": [value: number] }>();
</script>
<style scoped>
.pager {
  justify-content: center;
  gap: 12px;
  padding: 5px;
  border-top: 1px solid var(--game-line);
  flex: none;
}
.pager button:disabled {
  opacity: 0.45;
  cursor: default;
}
@media (pointer: coarse) {
  .pager button {
    min-height: 44px;
  }
}
</style>
