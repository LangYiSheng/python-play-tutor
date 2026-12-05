<template>
  <span
    class="star-rating"
    :class="[`star-rating--${size}`, { 'is-max': clamped >= total && total > 0 }]"
    :aria-label="`已获 ${clamped} / ${total} 星`"
    role="img"
  >
    <GameIcon
      v-for="n in total"
      :key="n"
      name="star"
      class="star-rating-icon"
      :class="{ 'is-filled': n <= clamped }"
    />
    <span v-if="showLabel" class="star-rating-text">{{ clamped }}/{{ total }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed } from "vue";
import GameIcon from "./GameIcon.vue";

const props = withDefaults(
  defineProps<{
    stars?: number | null;
    max?: number | null;
    size?: "sm" | "md" | "lg";
    showLabel?: boolean;
  }>(),
  {
    stars: 0,
    max: 3,
    size: "sm",
    showLabel: false,
  },
);

const total = computed(() => Math.max(1, Math.min(5, Math.floor(props.max ?? 3))));
const clamped = computed(() =>
  Math.max(0, Math.min(total.value, Math.floor(props.stars ?? 0))),
);
</script>

<style scoped>
.star-rating {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  vertical-align: middle;
  flex-shrink: 0;
}

.star-rating-icon {
  width: 14px;
  height: 14px;
  color: #bfa984;
  fill: transparent;
  stroke-width: 1.85;
}

.star-rating--md .star-rating-icon {
  width: 16px;
  height: 16px;
}

.star-rating--lg .star-rating-icon {
  width: 20px;
  height: 20px;
}

.star-rating-icon.is-filled {
  color: #c98a1c;
  fill: #e8b548;
}

.star-rating.is-max .star-rating-icon.is-filled {
  color: #b4730c;
  fill: #f0be4a;
}

.star-rating-text {
  margin-left: 3px;
  color: var(--game-muted, #7a6a52);
  font-size: var(--game-caption-size, 0.8125rem);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
</style>
