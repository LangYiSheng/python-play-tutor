<template>
  <CreationDialog
    :title="preview ? '学生视角试答' : '作品试答'"
    :busy="busy"
    @close="emit('close')"
  >
    <span v-if="!question && !error">正在读取题目…</span>
    <template v-if="question">
      <div>
        <span class="cr-tag">{{ kinds[question.kind] }}题</span>
      </div>
      <QuestionText class="trial-prompt" :text="question.prompt" />
      <input
        v-if="question.kind === 'fill'"
        v-model="text"
        :disabled="done || busy"
        maxlength="500"
        placeholder="填写答案"
      />
      <button
        v-for="(t, i) in options(question)"
        :key="i"
        class="cr-answer"
        :aria-pressed="selected.includes(t)"
        :disabled="busy || done"
        @click="choose(t)"
      >
        <b>{{ String.fromCharCode(65 + i) }}</b>
        <QuestionText choice :text="t" />
        <GameIcon v-if="selected.includes(t)" name="check" />
      </button>
      <div v-if="done" class="cr-hint">
        <b>{{ correct ? "回答正确" : "回答有误" }} · 答案</b>
        <QuestionText :text="question.answer" />
        <QuestionText v-if="question.explanation" :text="question.explanation" />
      </div>
    </template>
    <div v-if="error" role="alert" class="cr-error">{{ error }}</div>
    <template #actions>
      <button
        v-if="done || !question"
        class="town-primary"
        :disabled="busy"
        @click="emit('close')"
      >
        {{ preview ? "继续编辑" : "完成" }}
      </button>
      <button v-else class="town-primary" :disabled="busy" @click="submit">
        提交试答
      </button>
    </template>
  </CreationDialog>
</template>
<script setup lang="ts">
import { ref, computed } from "vue";
import CreationDialog from "./CreationDialog.vue";
import GameIcon from "../../shared/GameIcon.vue";
import QuestionText from "../practice/QuestionText.vue";
import { api } from "../../shared/api";
import { kinds, answers, options, type Question } from "./model";
const props = defineProps<{ preview?: Question; path?: string }>();
const emit = defineEmits<{ close: []; answered: [] }>();
const question = ref<Question | undefined>(props.preview),
  selected = ref<string[]>([]),
  text = ref(""),
  busy = ref(false),
  correct = ref<boolean>(),
  revision = ref<number>(),
  error = ref("");
const done = computed(() => correct.value !== undefined);
function choose(t: string) {
  if (question.value?.kind !== "multiple_choice") selected.value = [t];
  else
    selected.value = selected.value.includes(t)
      ? selected.value.filter((x) => x !== t)
      : [...selected.value, t];
}
async function request(answer?: string) {
  if (!props.path) return;
  busy.value = true;
  error.value = "";
  try {
    const result = await api.post<
      Omit<Question, "options"> & { options: string[]; correct?: boolean; revision: number }
    >(props.path, { answer, revision: revision.value });
    revision.value = result.revision;
    question.value = { ...result, options: result.options.join("\n") };
    correct.value = result.correct;
    if (done.value) emit("answered");
  } catch (e) {
    error.value = String(e);
  } finally {
    busy.value = false;
  }
}
function submit() {
  const q = question.value;
  if (!q) return;
  const given =
    q.kind === "fill"
      ? [text.value.trim()]
      : selected.value.map((t) => t.trim());
  if (!given[0]) {
    error.value = "请先作答";
    return;
  }
  error.value = "";
  if (props.preview)
    correct.value =
      JSON.stringify([...given].sort()) === JSON.stringify(answers(q).sort());
  else void request(given.join(","));
}
if (!props.preview) void request();
</script>
