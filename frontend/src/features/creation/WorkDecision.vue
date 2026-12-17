<template>
  <CreationDialog :title="label" :busy="busy" @close="emit('close')">
    <h3>{{ work.data.title || "未命名作品" }}</h3>
    <p>{{ description }}</p>
    <textarea v-if="needsNote" v-model="note" rows="3" maxlength="500"
      :placeholder="action === 'explain' ? '给老师的补充说明（必填）' : '申请原因（可选）'"
      aria-label="给老师的说明" />
    <p v-if="error" class="cr-error" role="alert">{{ error }}</p>
    <template #actions>
      <button class="town-secondary" :disabled="busy" @click="emit('close')">取消</button>
      <button class="town-primary" :disabled="busy || (action === 'explain' && !note.trim())"
        @click="confirm">{{ busy ? "处理中…" : label }}</button>
    </template>
  </CreationDialog>
</template>
<script setup lang="ts">
import { ref } from "vue";
import CreationDialog from "./CreationDialog.vue";
import { api, notify } from "../../shared/api";
import { actions, type Work, type AuthorAction } from "./model";
const props = defineProps<{ base: string; action: AuthorAction; work: Work }>();
const emit = defineEmits<{close: []; changed: []}>();
const busy = ref(false), note = ref(""), error = ref("");
const label = actions[props.action];
const needsNote = ["remove", "abandon", "explain"].includes(props.action);
const description = {
  delete: props.work.empty ? "空白草稿将直接删除，无法恢复。" : "移入回收站，7 天内可以恢复。",
  restore: "恢复后可继续编辑这份草稿。",
  purge: "题目和草稿内容将永久删除，无法恢复。",
  withdraw: props.work.published ? "撤回后可以继续修改，原题仍暂停投放。" : "撤回后恢复为草稿，可以修改或删除。",
  remove: "教师同意后停止投放并撤展，已有作答和松果记录保留。",
  abandon: "同意后作品将下架，未提交的修改将丢弃。",
  cancel: "取消后保留作品原来的状态。",
  explain: "说明将交给本班教师。教师复核前作品继续暂停。",
  archive: "移至「已归档」，保留作品和奖励明细。",
  unarchive: "移回「已下架」，不会重新投放。",
}[props.action];
async function confirm() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const result = await api.post<{state:string}>(props.base + "/works/" + props.work.id, {
      action: props.action, version: props.work.version, note: note.value.trim(),
    });
    notify(result.state === "trash" ? "已移入回收站" : result.state === "deleted" ? "草稿已删除" : label + "成功");
    emit("changed");
  } catch (e) {
    error.value = String(e);
  } finally {
    busy.value = false;
  }
}
</script>
<style scoped>
textarea { width: 100%; padding: 10px; background: var(--game-paper-raised); border: 1px solid var(--game-line); border-radius: 8px; resize: vertical; font: inherit; color: inherit; }
</style>
