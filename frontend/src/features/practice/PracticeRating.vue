<template>
  <details class="rating">
    <summary>{{ message || "评价这道题 · 报告问题" }}</summary>
    <div>
      <button
        v-for="n in [1, -1]"
        :key="n"
        :aria-pressed="form.vote === n"
        @click="form.vote = form.vote === n ? 0 : n"
      >
        {{ n === 1 ? "有帮助" : "没帮助" }}
      </button>
      <select v-model="form.reason">
        <option value="">选择原因（可选）</option>
        <option
          v-for="r in [
            '解析清楚',
            '贴合课件',
            '题意不清',
            '答案有误',
            '难度不合适',
          ]"
          :key="r"
        >
          {{ r }}
        </option>
      </select>
      <label><input v-model="form.report" type="checkbox" />报告问题</label>
      <input
        v-model="form.note"
        maxlength="500"
        placeholder="补充说明（可选）"
      />
      <button class="primary" @click="save">保存评价</button>
    </div>
  </details>
</template>
<script setup lang="ts">
import { reactive, ref } from "vue";
import { api } from "../../shared/api";
const props = defineProps<{ cid: number | null; sid: string }>();
const form = reactive({ vote: 0, reason: "", note: "", report: false });
const message = ref("");
const initial = JSON.stringify(form);
void api
  .get<typeof form | null>(`/creation/${props.cid}/feedback/mine/${props.sid}`)
  .then((saved) => {
    if (saved && JSON.stringify(form) === initial) {
      Object.assign(form, saved);
      message.value = "已评价 · 修改";
    }
  })
  .catch(() => {
    message.value = "未能加载评价";
  });
async function save() {
  try {
    const r = await api.put<{ preview: boolean }>(
      `/creation/${props.cid}/feedback/${props.sid}`,
      form,
    );
    message.value = r.preview
      ? "体验评价已保存，不计入统计"
      : "评价已保存 · 修改";
  } catch (e) {
    message.value = String(e);
  }
}
</script>
<style scoped>
.rating {
  padding: 10px 16px;
  background: #fffae9;
  color: #513d29;
  border-radius: 10px;
}
summary {
  cursor: pointer;
}
.rating div {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
}
button[aria-pressed="true"] {
  background: #246448;
  color: white;
}
</style>
