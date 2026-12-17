<template>
  <div class="cr-layout shelf">
    <aside class="cr-panel rail">
      <GamePanelHeader icon="folder" title="作品分类" />
      <nav>
        <button
          v-for="(item, i) in categories"
          :key="item.title"
          :aria-pressed="selected === i"
          @click="selected = i"
        >
          <GameIcon :name="item.icon" />{{ item.title }}
          <small>{{ item.count }}</small>
        </button>
      </nav>
    </aside>
    <section class="cr-panel">
      <GamePanelHeader icon="journal" :title="categories[selected]?.title" :detail="room" />
      <div class="content" ref="content">
        <div class="cr-row income">
          <img class="cr-coin" :src="coin" alt="" />累计创作收入 <strong>{{ result.earned }}</strong> 松果
          <button class="cr-icon" @click="ledger = true"><GameIcon name="list" />松果明细</button>
        </div>
        <div class="filters cr-row">
          <input
            v-model="search"
            type="search"
            aria-label="搜索作品标题"
            placeholder="搜索作品标题"
            @keydown.esc.stop
          />
          <select v-model="chapter" aria-label="筛选作品章节">
            <option value="">全部章节</option>
            <option v-for="c in chapters" :key="c.id" :value="String(c.id)">{{ c.title }}</option>
          </select>
          <select v-model="order" aria-label="作品排序">
            <option value="priority">待办优先</option>
            <option value="recent">最近更新</option>
          </select>
        </div>
        <p v-if="error" class="cr-hint">{{ error }} <button class="cr-icon" @click="reload">重试</button></p>
        <div v-else-if="result.items.length" class="shelf-grid">
          <article v-for="w in result.items" :key="w.id">
            <div class="cr-row">
              <span class="stamp"
                ><GameIcon
                  :name="
                    w.data.kind === 'fill' ? 'description' : w.data.kind === 'boolean' ? 'check' : 'cases'
                  "
              /></span>
              <div class="crop">
                <b>{{ w.data.title || "未命名作品" }}</b
                ><small>{{ kinds[w.data.kind] }}题 · {{ point(w) }}</small>
              </div>
              <span
                class="cr-tag"
                :class="{
                  amber: w.returned || w.state === 'review',
                  green: w.state === 'accepted',
                }"
                >{{ states[status(w)] }}</span
              >
            </div>
            <small v-if="w.request" class="cr-hint"
              >{{
                w.request === "remove"
                  ? "等待教师确认下架"
                  : w.request === "abandon"
                    ? "等待教师确认放弃修订"
                    : "补充说明已提交"
              }}{{ w.author_note ? " · " + w.author_note : "" }}</small
            >
            <small v-if="w.reply" class="cr-hint">教师回复 · {{ w.reply }}</small>
            <small v-if="w.expires" class="cr-hint"
              >{{ new Date(w.expires).toLocaleString("zh-CN") }} 到期</small
            >
            <small v-else-if="w.returned && w.note" class="cr-hint">{{ w.note }}</small>
            <small v-else-if="w.state === 'draft'"
              >{{ chapters.find((c) => c.id === w.data.chapter)?.title || "章节暂不可用" }}
              ·
              {{ w.data.citation ? "引用第 " + w.data.citation + " 页" : "尚未引用" }}</small
            >
            <small v-else-if="w.state === 'review'">{{
              w.updated ? new Date(w.updated).toLocaleDateString("zh-CN") + " 投稿" : "已投稿"
            }}</small>
            <small v-else-if="w.pause && !w.reply && !w.request" class="cr-hint">{{ w.pause }}</small>
            <small v-else class="cr-row"
              ><GameIcon name="like" />{{ w.stats.likes }} <img class="cr-coin" :src="coin" alt="松果" />{{
                reward(w)
              }}</small
            >
            <div class="cr-row bottom">
              <button
                v-if="workActions(w).length && (w.state !== 'paused' || w.request)"
                class="cr-icon"
                title="管理作品"
                :aria-label="'管理作品 ' + w.data.title"
                @click="manage = w"
              >
                •••
              </button>
              <button
                v-if="w.state === 'paused' && !w.request"
                class="cr-icon"
                @click="decision = { work: w, action: 'explain' }"
              >
                补充说明
              </button>
              <span v-if="w.stats.featured" class="cr-tag amber"><GameIcon name="star" />教师精选</span>
              <button
                v-if="w.state === 'draft' && !w.request"
                class="town-primary"
                @click="emit('resume', w)"
              >
                <GameIcon name="practice" />{{ w.returned ? "修改" : "续写" }}
              </button>
              <button v-else-if="w.state !== 'trash'" class="cr-icon" @click="detail = w">
                查看详情<GameIcon name="arrowRight" />
              </button>
            </div>
          </article>
        </div>
        <p v-else-if="!busy" class="cr-empty">
          {{
            search || chapter
              ? "没有符合条件的作品"
              : selected
                ? "这个分类暂时没有作品"
                : chapters.length
                  ? "还没有作品，去给同学出一道题吧。"
                  : "完成一轮正式客观练习后，即可为该章出题。"
          }}
        </p>
      </div>
      <CreationPager v-model:page="page" :total="result.total" :size="12" />
    </section>
  </div>
  <CreationDialog v-if="manage" :title="manage.data.title || '未命名作品'" @close="manage = undefined">
    <button
      v-for="action in workActions(manage)"
      :key="action"
      class="cr-answer"
      @click="
        decision = { work: manage, action };
        manage = undefined;
      "
    >
      {{
        action === "delete" && manage.returned
          ? "放弃投稿"
          : action === "withdraw" && manage.published
            ? "撤回修订"
            : actions[action]
      }}
    </button>
  </CreationDialog>
  <WorkDecision
    v-if="decision"
    v-bind="decision"
    :base="base"
    @close="decision = undefined"
    @changed="
      decision = undefined;
      reload();
    "
  />
  <CreationDialog v-if="detail" :title="detail.data.title" @close="detail = undefined">
    <div class="cr-row">
      <span class="cr-tag">{{ states[status(detail)] }}</span
      >{{ point(detail) }}
      <span v-if="detail.stats.featured" class="cr-tag amber">教师精选</span>
    </div>
    <div v-if="detail.pause" class="cr-hint">
      <p>{{ detail.pause }}</p>
      <p v-if="detail.reply">教师回复 · {{ detail.reply }}</p>
      <p v-if="detail.request">补充说明已提交</p>
      <button
        v-else
        class="cr-icon"
        @click="
          decision = { work: detail, action: 'explain' };
          detail = undefined;
        "
      >
        补充说明
      </button>
    </div>
    <div class="summary">
      <span
        v-for="(val, name) in {
          有效作答: detail.stats.reach + ' 人',
          正确率: detail.stats.accuracy === null ? '—' : detail.stats.accuracy + '%',
          同学认可: detail.stats.likes + ' 人',
          创作奖励: reward(detail) + ' 松果',
        }"
        :key="name"
        ><small>{{ name }}</small
        ><b>{{ val }}</b></span
      >
    </div>
    <div v-if="Object.keys(detail.stats.reasons).length" class="cr-row">
      <span v-for="(count, r) in detail.stats.reasons" :key="r" class="cr-tag green"
        >{{ r }} × {{ count }}</span
      >
    </div>
    <h3>{{ detail.data.prompt }}</h3>
    <p v-for="(o, i) in options(detail.data)" :key="i">{{ String.fromCharCode(i + 65) }}　{{ o }}</p>
    <div class="cr-hint">
      <b>答案　{{ detail.data.answer }}</b>
      <p>{{ detail.data.explanation }}</p>
    </div>
  </CreationDialog>
  <CreationLedger v-if="ledger" :base="base" :earned="result.earned" @close="ledger = false" />
</template>
<script setup lang="ts">
import { computed, ref, watch } from "vue";
import CreationLedger from "./CreationLedger.vue";
import CreationPager from "./CreationPager.vue";
import { useCreationPage } from "./useCreationPage";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import GameIcon from "../../shared/GameIcon.vue";
import CreationDialog from "./CreationDialog.vue";
import WorkDecision from "./WorkDecision.vue";
import {
  options,
  actions,
  workActions,
  type AuthorAction,
  states,
  status,
  kinds,
  type Work,
  type Chapter,
} from "./model";
const props = defineProps<{
  room: string;
  chapters: Chapter[];
  base: string;
}>();
const emit = defineEmits<{ resume: [w: Work] }>();
const decision = ref<{ work: Work; action: AuthorAction }>();
const manage = ref<Work>();
const selected = ref(0),
  detail = ref<Work>(),
  ledger = ref(false);
const coin = "/assets/pixel/props/market/pinecone_coin.png";
const reward = (w: Work) => w.stats.reward;
function point(w: Work) {
  return (
    props.chapters.find((c) => c.id === w.data.chapter)?.points.find((p) => p.id === w.data.point)?.title ||
    "原知识点暂不可用"
  );
}
const workKeys = [
  "all",
  "draft",
  "review",
  "returned",
  "accepted",
  "paused",
  "retired",
  "archived",
  "trash",
  "preview",
] as const;
const icons = [
  "grid",
  "description",
  "clock",
  "message",
  "check",
  "pause",
  "stop",
  "folder",
  "reset",
  "play",
] as const;
const chapter = ref(""),
  order = ref("priority"),
  search = ref(""),
  content = ref<HTMLElement>();
const { result, error, busy, reload, page } = useCreationPage(
  props.base + "/works",
  () => ({
    category: workKeys[selected.value] ?? "all",
    search: search.value.trim(),
    order: order.value,
    ...(chapter.value ? { chapter: chapter.value } : {}),
  }),
  { items: [] as Work[], counts: {} as Record<string, number>, page: 1, total: 0, earned: 0 },
);
const categories = computed(() =>
  workKeys
    .map((key, i) => ({
      title: key === "all" ? "全部作品" : states[key],
      icon: icons[i]!,
      count: result.value.counts[key] ?? 0,
    }))
    .filter((item, i) => workKeys[i] !== "preview" || item.count || selected.value === i),
);
watch([selected, chapter, order, search, page], () => content.value?.scrollTo(0, 0));
</script>
<style scoped>
.shelf {
  grid-template-columns: clamp(200px, 19%, 280px) minmax(0, 1fr);
}
nav {
  padding: 10px;
  overflow: auto;
}
nav button {
  display: flex;
  align-items: center;
  gap: 9px;
  height: 42px;
  margin-bottom: 4px;
  padding: 0 10px;
  width: 100%;
  white-space: nowrap;
  cursor: pointer;
  color: var(--game-ink);
  border: 1px solid transparent;
  background: transparent;
  border-radius: 8px;
  font-size: 0.875rem;
}
nav button:hover {
  background: #284b4312;
}
nav button[aria-pressed="true"] {
  background: #e8eddc;
  border-color: #aec19b;
  font-weight: 600;
  color: var(--game-forest);
}
nav svg {
  width: 16px;
  height: 16px;
}
nav small,
.shelf .bottom button:last-child,
.cr-row > .cr-tag,
.income button {
  margin-left: auto;
}
.rail nav button {
  margin-left: 0;
}
.filters {
  margin-top: 12px;
}
.filters input {
  flex: 1 1 140px;
}
.filters select {
  max-width: min(42%, 220px);
}
.content {
  flex: 1;
  padding: 16px;
  overflow: auto;
}
.income {
  padding: 13px 16px;
  border-radius: 9px;
  border: 1px solid #dcc795;
  background: linear-gradient(110deg, #f9eed1, #fff9ee);
  font-size: 0.875rem;
}
.income strong {
  font-size: 1.3125rem;
  color: #8f560d;
}
.shelf-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
  gap: 12px;
  margin-top: 12px;
}
h3 {
  font-size: 0.9375rem;
  color: var(--game-forest);
  margin: 20px 0 0;
}
article {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 11px;
  padding: 15px 15px 0;
  border-radius: 9px;
  border: 1px solid #ddcdaf;
  background: var(--game-paper-raised);
  overflow-wrap: anywhere;
}
article:hover {
  border-color: #9eae86;
}
article .cr-row {
  flex-wrap: nowrap;
}
article b {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--game-forest);
  font-size: 0.9375rem;
}
.crop {
  min-width: 0;
}
.crop small {
  display: block;
  margin-top: 3px;
}
.stamp {
  display: grid;
  place-items: center;
  flex: none;
  width: 36px;
  height: 36px;
  background: #e7eddc;
  border: 1px solid #c1cfb1;
  border-radius: 8px;
  color: var(--game-forest);
}
.shelf article .bottom {
  flex-wrap: wrap;
}
.shelf article {
  min-width: 0;
  overflow-wrap: anywhere;
}
.shelf .bottom > :last-child:not(.work-action) {
  margin-left: auto;
}
.bottom {
  margin-top: auto;
  border-top: 1px solid #e7dbbf;
  min-height: 46px;
  padding: 6px 0;
}
.bottom > .cr-tag {
  margin-left: 0;
}
.summary {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
  padding: 14px;
  background: #e8eddc;
  border-radius: 9px;
}
.summary b {
  display: block;
  color: var(--game-forest);
}
@media (max-width: 850px) {
  .shelf {
    display: flex;
    flex-direction: column;
  }
  .shelf > .rail.cr-panel {
    flex: 0 0 auto;
  }
  .shelf .content {
    padding: 10px;
  }
  .shelf .income {
    padding: 10px;
    gap: 5px;
  }
  .shelf .filters {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .shelf .filters input {
    grid-column: 1 / -1;
  }
  .shelf .filters select {
    width: 100%;
    max-width: 100%;
  }
  .shelf nav button {
    flex: none;
  }
  .shelf .rail nav {
    max-width: 100%;
  }
  .shelf .income strong {
    font-size: 1rem;
  }
  .rail header {
    display: none;
  }
  nav {
    display: flex;
    padding: 4px;
  }
  nav button {
    width: auto;
    margin: 0;
  }
  .summary {
    grid-template-columns: 1fr 1fr;
  }
}
</style>
