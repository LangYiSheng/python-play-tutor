<template>
  <kbd
    class="game-keycap"
    :class="[
      `game-keycap--${size}`,
      {
        'is-wide': isWide,
        'is-empty': isEmpty,
      },
    ]"
  >
    {{ displayText }}
  </kbd>
</template>

<script setup lang="ts">
import { computed } from "vue";
import {
  getActionPrimaryLabel,
  type ActionId,
} from "../../../shared/input/actions";
import { useStudentPreferences } from "./studentPreferences";

const props = withDefaults(
  defineProps<{
    action?: ActionId;
    label?: string;
    size?: "sm" | "md";
    emptyFallback?: string;
  }>(),
  {
    size: "md",
    emptyFallback: "未设置",
  },
);

const studentPrefs = useStudentPreferences();

const isEmpty = computed(() => {
  if (props.label !== undefined) {
    return props.label.trim() === "" || props.label === props.emptyFallback;
  }
  if (!props.action) return true;
  if (props.action === "system.back") return false;
  const binding = studentPrefs.resolvedKeybindings[props.action];
  return binding.primary === null && binding.secondary === null;
});

const displayText = computed(() => {
  if (props.label !== undefined) {
    return props.label.trim() || props.emptyFallback;
  }
  if (!props.action) return props.emptyFallback;
  return getActionPrimaryLabel(
    studentPrefs.resolvedKeybindings,
    props.action,
    props.emptyFallback,
  );
});

const isWide = computed(() => displayText.value.length > 2);
</script>

<style scoped>
.game-keycap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #c7b699;
  border-bottom: 3px solid #bfa984;
  border-radius: 7px;
  background: linear-gradient(180deg, #fffdf8 0%, #f9f1e2 100%);
  color: var(--game-forest, #284b43);
  font-family: inherit;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  user-select: none;
  box-sizing: border-box;
}

.game-keycap--md {
  min-width: 38px;
  height: 34px;
  padding: 0 9px;
  font-size: var(--game-label-size, 0.875rem);
}

.game-keycap--md.is-wide {
  min-width: 54px;
  padding: 0 11px;
}

.game-keycap--sm {
  min-width: 28px;
  height: 24px;
  padding: 0 6px;
  border-bottom-width: 2px;
  border-radius: 5px;
  font-size: var(--game-caption-size, 0.75rem);
}

.game-keycap--sm.is-wide {
  min-width: 42px;
  padding: 0 8px;
}

.game-keycap.is-empty {
  border-style: dashed;
  border-color: #d0c3ab;
  border-bottom-width: 1.5px;
  background: #faf5ea;
  color: var(--game-muted, #7a6d59);
  font-weight: 600;
}
</style>
