<template>
  <section class="practice-rating">
    <div class="cr-row">
      <button
        v-for="n in [1, -1]"
        :key="n"
        class="town-secondary"
        :class="{ 'cr-on': saved.vote === n }"
        :disabled="busy || failed"
        @click="open(n)"
      >
        <GameIcon :name="n === 1 ? 'like' : 'dislike'" />{{
          n === 1
            ? saved.vote === 1
              ? "已认可"
              : "有帮助"
            : saved.vote === -1
              ? "已点踩"
              : "没帮助"
        }}
      </button>
      <div class="cr-row report">
        <span v-if="author" class="question-kind">出题人 · {{ author }}</span>
        <button class="cr-icon" :disabled="busy || failed" @click="open(0)">
          <GameIcon name="flag" />{{ saved.report ? "查看报告" : "报告问题" }}
        </button>
      </div>
    </div>
    <small v-if="message" role="status"
      >{{ message }}
      <button v-if="failed" class="cr-icon" @click="load">重试</button></small
    >
    <CreationDialog
      v-if="visible"
      :title="report ? '报告问题' : '评价这道题'"
      :busy="busy"
      @close="visible = false"
    >
      <div v-if="!report" class="cr-row switch-vote">
        <button
          v-for="n in [1, -1]"
          :key="n"
          class="town-secondary"
          :class="{ 'cr-on': draft.vote === n }"
          @click="
            draft.vote = n;
            draft.reason = '';
          "
        >
          <GameIcon :name="n === 1 ? 'like' : 'dislike'" />{{
            n === 1 ? "有帮助" : "没帮助"
          }}
        </button>
      </div>
      <b>{{ report ? "问题类型" : "原因（可选）" }}</b>
      <div class="cr-row">
        <button
          v-for="t in reasons"
          :key="t"
          :class="['town-secondary', reason === t ? 'cr-on' : '']"
          @click="reason = reason === t ? '' : t"
        >
          {{ t }}
        </button>
      </div>
      <textarea
        v-model="note"
        maxlength="500"
        rows="4"
        placeholder="补充说明（可选）"
      />
      <div v-if="error" class="cr-error" role="alert">{{ error }}</div>
      <template #actions>
        <small>不会影响成绩</small>
        <button
          v-if="!report && saved.vote"
          class="cr-icon"
          :disabled="busy"
          @click="save(true)"
        >
          撤销评价
        </button>
        <button
          class="town-secondary"
          :disabled="busy"
          @click="visible = false"
        >
          取消</button
        ><button
          class="town-primary"
          :disabled="busy || (report && !reason)"
          @click="save(false)"
        >
          {{ report ? "提交报告" : "保存评价" }}
        </button>
      </template>
    </CreationDialog>
  </section>
</template>
<script setup lang="ts">
import { ref, computed } from "vue";
import { api } from "../../shared/api";
import GameIcon from "../../shared/GameIcon.vue";
import CreationDialog from "../creation/CreationDialog.vue";
const props = defineProps<{ cid: number | null; sid: string; author?: string }>();
const base = "/creation/" + props.cid + "/feedback/";
const empty = {
  vote: 0,
  reason: "",
  note: "",
  report: false,
  report_note: "",
  report_reason: "",
};
const saved = ref({ ...empty }),
  draft = ref({ ...empty }),
  message = ref(""),
  busy = ref(false),
  visible = ref(false),
  report = ref(false),
  failed = ref(false),
  error = ref("");
const reasons = computed(() =>
  report.value
    ? ["题意不清", "答案有误", "解析有误", "样例问题", "其他"]
    : draft.value.vote === 1
      ? ["解析清楚", "贴合课件", "难度合适"]
      : ["题意不清", "难度不合适", "解析难懂"],
);
const reason = computed({
  get: () => (report.value ? draft.value.report_reason : draft.value.reason),
  set: (v: string) => {
    draft.value[report.value ? "report_reason" : "reason"] = v;
  },
});
const note = computed({
  get: () => (report.value ? draft.value.report_note : draft.value.note),
  set: (v: string) => {
    draft.value[report.value ? "report_note" : "note"] = v;
  },
});
function open(vote: number) {
  report.value = vote === 0;
  draft.value = { ...saved.value };
  error.value = "";
  if (!report.value && draft.value.vote !== vote) {
    draft.value.vote = vote;
    draft.value.reason = "";
  }
  visible.value = true;
}
async function load() {
  busy.value = true;
  try {
    saved.value = (await api.get<typeof empty | null>(
      base + "mine/" + props.sid,
    )) ?? { ...empty };
    failed.value = false;
    message.value = "";
  } catch {
    failed.value = true;
    message.value = "未能加载评价";
  } finally {
    busy.value = false;
  }
}
async function save(clear: boolean) {
  busy.value = true;
  const data = { ...draft.value };
  if (clear) Object.assign(data, { vote: 0, note: "", reason: "" });
  if (report.value) data.report = true;
  try {
    const result = await api.put<{ preview: boolean }>(base + props.sid, data);
    saved.value = data;
    message.value = result.preview
      ? "体验评价不计入统计"
      : clear
        ? "已撤销评价"
        : report.value
          ? "问题已报告"
          : "评价已保存，可再次点击修改";
    visible.value = false;
  } catch (e) {
    error.value = String(e);
  } finally {
    busy.value = false;
  }
}
void load();
</script>
<style scoped>
.practice-rating {
  padding: 10px 14px;
  background: var(--game-paper);
  color: var(--game-ink);
  flex: none;
}
.report {
  margin-left: auto;
  justify-content: flex-end;
}
.practice-rating .report .question-kind {
  margin-bottom: 0;
}
.switch-vote button {
  flex: 1;
}
</style>
