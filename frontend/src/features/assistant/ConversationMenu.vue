<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount, watch } from "vue";
import { Search, X, MessageSquare, Check, PinOff, Pin, ChevronDown } from "@lucide/vue";
import { api, notify } from "../../shared/api";
import type { Target } from "./conversation";
const props = defineProps<{ current: string; target: Target; page?: number; question?: string }>();
const emit = defineEmits<{ choose: [id: string]; close: [] }>();
type Row = { id: string; title: string; pinned: boolean; updated: string | null };
const list = ref<HTMLElement>(),
  input = ref<HTMLInputElement>();
const find = ref(""),
  filter = ref("all"),
  rows = ref<Row[]>([]);
const loading = ref(false),
  hasMore = ref(false),
  failed = ref(false);
const tabs = computed(
  () =>
    [
      ["all", "全部"],
      ["pin", "已置顶"],
      ...(props.question || props.page ? [["here", props.question ? "本题" : "本页"]] : []),
    ] as [string, string][],
);
let request = 0,
  timer: ReturnType<typeof setTimeout> | undefined;
function when(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return date.toDateString() === new Date().toDateString()
    ? date.toTimeString().slice(0, 5)
    : date.getMonth() + 1 + "月" + date.getDate() + "日";
}
async function load(reset: boolean) {
  if (!reset && loading.value) return;
  const id = ++request;
  loading.value = true;
  failed.value = false;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(props.target)) if (value != null) params.set(key, String(value));
  if (find.value.trim()) params.set("query", find.value.trim());
  if (filter.value === "pin") params.set("pinned", "true");
  if (filter.value === "here") {
    if (props.question) params.set("question_id", props.question);
    else if (props.page) params.set("page_no", String(props.page));
  }
  if (!reset) params.set("offset", String(rows.value.length));
  try {
    const data = await api.get<{ items: Row[]; more: boolean }>("/assistant/sessions?" + params);
    if (id !== request) return;
    rows.value = reset
      ? data.items
      : rows.value.concat(data.items.filter((r) => !rows.value.some((c) => c.id === r.id)));
    hasMore.value = data.more;
    if (reset && list.value) list.value.scrollTop = 0;
  } catch {
    if (id === request) failed.value = true;
  } finally {
    if (id === request) loading.value = false;
  }
}
async function pinSession(row: Row) {
  try {
    await api.post("/assistant/sessions/" + row.id + "/pin", { pinned: !row.pinned });
    await load(true);
  } catch {
    notify("未能更新置顶状态，请稍后再试。");
  }
}
function scrolled() {
  const el = list.value;
  if (el && hasMore.value && el.scrollHeight - el.clientHeight - el.scrollTop < 40) void load(false);
}
watch([filter, find, () => props.question, () => props.page], () => {
  clearTimeout(timer);
  request++;
  loading.value = true;
  rows.value = [];
  hasMore.value = false;
  timer = setTimeout(() => void load(true), find.value ? 180 : 0);
});
function onEsc(e: KeyboardEvent) {
  if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented) {
    e.preventDefault();
    e.stopPropagation();
    emit("close");
  }
}
onMounted(() => {
  input.value?.focus({ preventScroll: true });
  document.addEventListener("keydown", onEsc, true);
  void load(true);
});
onBeforeUnmount(() => {
  clearTimeout(timer);
  request++;
  document.removeEventListener("keydown", onEsc, true);
});
</script>
<template>
  <section class="conversation-pop" data-escape-layer="true" role="dialog" aria-label="切换对话">
    <div class="pop-search">
      <Search />
      <input
        ref="input"
        v-model="find"
        placeholder="搜索对话标题"
        maxlength="100"
        aria-label="搜索对话"
        @keydown.enter="!$event.isComposing && rows.length && emit('choose', rows[0]!.id)"
      />
      <button
        v-if="find"
        aria-label="清空搜索"
        @click="
          find = '';
          input?.focus();
        "
      >
        <X />
      </button>
    </div>
    <div class="categories">
      <button v-for="[id, t] in tabs" :key="id" :aria-pressed="filter === id" :title="t" @click="filter = id">
        {{ t }}
      </button>
    </div>
    <div class="recent-sessions" ref="list" @scroll.passive="scrolled">
      <p v-if="failed" class="no-convs">对话加载失败，请稍后重试。</p>
      <p v-else-if="!rows.length && !loading" class="no-convs">
        {{ find ? "没有找到相关对话" : filter === "pin" ? "还没有置顶的对话" : "这里还没有对话" }}
      </p>
      <div v-for="c of rows" :key="c.id" class="conv-item" :class="{ active: current === c.id }">
        <button class="resume" :aria-current="current === c.id" :title="c.title" @click="emit('choose', c.id)">
          <Check v-if="current === c.id" />
          <MessageSquare v-else />
          <span>{{ c.title }}</span>
          <time>{{ when(c.updated) }}</time>
        </button>
        <button
          class="pin-item"
          :aria-pressed="!!c.pinned"
          :aria-label="c.pinned ? '取消置顶' : '置顶对话'"
          :title="c.pinned ? '取消置顶' : '置顶对话'"
          @click="pinSession(c)"
        >
          <PinOff v-if="c.pinned" />
          <Pin v-else />
        </button>
      </div>
      <button class="more-convs" v-if="hasMore" :disabled="loading" @click="load(false)">
        更早的对话
        <ChevronDown />
      </button>
    </div>
  </section>
</template>
