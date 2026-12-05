<template>
  <RegionTownMapWorkspace
    entry-mode="teleport"
    @subview-back="$emit('subview-back', $event)"
  />
</template>

<script setup lang="ts">
import RegionTownMapWorkspace from "./map/RegionTownMapWorkspace.vue";
import type { SubviewBackAction } from "./map/types";

defineEmits<{
  "subview-back": [action: SubviewBackAction | null];
}>();
</script>
