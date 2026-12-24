<template>
  <CreationDialog title="创作松果明细" @close="emit('close')">
    <div class="banner cr-row">
      <img class="cr-coin" :src="coin" alt="" />
      累计创作收入 <b>{{ earned }} 松果</b>
    </div>
    <div class="filter cr-row">
      <input type="search" aria-label="搜索奖励作品" placeholder="搜索作品" v-model="search" />
      <select v-model="kind" aria-label="奖励类型">
        <option value="">全部奖励</option>
        <option v-for="(label, key) in names" :key="key" :value="key">{{ label }}</option>
      </select>
      <button
        class="cr-icon"
        @click="
          dates = !dates;
          if (!dates) {
            since = '';
            until = '';
          }
        "
      >
        {{ dates ? "不限日期" : "按日期" }}
      </button>
    </div>
    <div v-if="dates" class="filter cr-row">
      <input v-model="since" type="date" aria-label="开始日期" :max="until" />至
      <input v-model="until" type="date" aria-label="结束日期" :min="since" />
    </div>
    <p v-if="error" role="alert">{{ error }} <button class="cr-icon" @click="reload">重试</button></p>
    <p v-else-if="!busy && !result.total">暂无符合条件的创作奖励</p>
    <small v-else-if="search || kind || since || until"
      >筛选结果 · {{ result.total }} 件作品 · {{ result.amount }} 松果</small
    >
    <div class="entries" ref="entries">
      <section v-for="w in result.items" :key="w.id">
        <button class="entry" :aria-expanded="opened === w.id" @click="opened = opened === w.id ? '' : w.id">
          <GameIcon name="arrowRight" /><span>{{ w.title }}</span
          ><strong>+{{ w.amount }}</strong>
        </button>
        <div v-if="opened === w.id" class="breakdown">
          <template v-for="(label, key) in names" :key="key">
            <p v-if="w[key]" class="cr-row">
              {{ label }}{{ key === "recognition" ? " × " + w[key] : "" }}<b>+{{ w[key] }}</b>
            </p>
          </template>
          <button class="cr-icon" @click="showTimes = !showTimes">
            {{ showTimes ? "收起记录" : "查看到账记录" }}
          </button>
          <template v-if="showTimes">
            <p v-if="detail.error.value">{{ detail.error.value }}</p>
            <p v-else-if="detail.busy.value">读取中…</p>
            <template v-else>
              <p v-for="(r, i) in detail.result.value.items" :key="i" class="cr-row">
                <small>{{ new Date(r.time).toLocaleString("zh-CN") }}</small
                >{{ names[r.kind] }}<b>+{{ r.amount }}</b>
              </p>
              <CreationPager v-model:page="detail.page.value" :size="10" :total="detail.result.value.total" />
            </template>
          </template>
        </div>
      </section>
    </div>
    <CreationPager v-model:page="page" :size="10" :total="result.total" />
  </CreationDialog>
</template>
<script setup lang="ts">
import { ref, watch } from "vue";
import CreationDialog from "./CreationDialog.vue";
import CreationPager from "./CreationPager.vue";
import GameIcon from "../../shared/GameIcon.vue";
import { useCreationPage } from "./useCreationPage";
const coin = "/assets/pixel/props/market/pinecone_coin.png";
const props = defineProps<{ base: string; earned: number }>();
const emit = defineEmits<{ close: [] }>();
const names = { adoption: "章节首次采纳", featured: "教师精选", recognition: "同学认可" };
type Summary = { id: string; title: string; amount: number } & Record<keyof typeof names, number>;
type Receipt = { kind: keyof typeof names; amount: number; time: string };
const search = ref(""),
  kind = ref(""),
  opened = ref(""),
  since = ref(""),
  until = ref("");
const dates = ref(false),
  showTimes = ref(false),
  entries = ref<HTMLElement>();
const filters = () => ({
  search: search.value.trim(),
  kind: kind.value,
  since: since.value,
  until: until.value,
});
const url = props.base + "/ledger";
const { result, page, error, busy, reload } = useCreationPage(url, filters, {
  items: [] as Summary[],
  page: 1,
  total: 0,
  amount: 0,
});
const detail = useCreationPage(
  url,
  () => ({ ...filters(), wid: opened.value }),
  { items: [] as Receipt[], page: 1, total: 0 },
  () => showTimes.value && !!opened.value,
);
watch(
  opened,
  () => {
    showTimes.value = false;
    detail.page.value = 1;
  },
  { flush: "sync" },
);
watch([page, search, kind, since, until], () => {
  opened.value = "";
  entries.value?.scrollTo(0, 0);
});
</script>
<style scoped>
.banner {
  padding: 12px;
  background: #f8edcf;
  border-radius: 8px;
}
.banner b,
.breakdown b {
  margin-left: auto;
  color: #8f560d;
}
.filter input {
  flex: 1;
  width: 0;
}
.entries {
  overflow: auto;
  max-height: min(52dvh, 480px);
}
.entry {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  padding: 13px 6px;
  text-align: left;
  background: none;
  color: var(--game-forest);
  border: 0;
  border-bottom: 1px solid var(--game-line);
  cursor: pointer;
  font-weight: 600;
}
.entry svg {
  width: 15px;
  flex: none;
}
.entry[aria-expanded="true"] svg {
  transform: rotate(90deg);
}
.entry strong {
  margin-left: auto;
  color: #8f560d;
}
.breakdown {
  padding: 10px 16px;
  background: var(--game-paper-raised);
  font-size: 0.875rem;
}
.breakdown p {
  padding-block: 3px;
}
</style>
