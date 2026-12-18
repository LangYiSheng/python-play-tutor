<template>
  <dialog
    ref="modal"
    class="creation-modal"
    data-escape-layer="true"
    @keydown.stop
    @cancel.prevent="!busy && emit('close')"
    @click.self="!busy && emit('close')"
  >
    <div>
      <GamePanelHeader :title="title"
        ><template #actions
          ><button
            type="button"
            class="cr-icon"
            :disabled="busy"
            aria-label="关闭"
            @click="emit('close')"
          >
            <GameIcon name="close" /></button></template
      ></GamePanelHeader>
      <div class="cr-body"><slot /></div>
      <footer v-if="$slots.actions" class="cr-foot">
        <slot name="actions" />
      </footer>
    </div>
  </dialog>
</template>
<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from "vue";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import GameIcon from "../../shared/GameIcon.vue";
import "./common.css";
defineProps<{ title: string; busy?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const modal = ref<HTMLDialogElement>();
onMounted(() => modal.value?.showModal());
onBeforeUnmount(() => modal.value?.close());
</script>
