<template>
  <div class="cr-layout exhibition">
    <aside class="cr-panel">
      <GamePanelHeader icon="grid" title="作品分类" />
      <div class="rail">
        <nav aria-label="作品分类">
          <button
            v-for="(item, i) in categories"
            :key="item.title"
            :aria-pressed="selected === i"
            @click="selected = i"
          >
            <GameIcon :name="item.icon" />{{ item.title }}
            <small>{{ result.counts[i] ?? 0 }}</small>
          </button>
        </nav>
        <h3><GameIcon name="book" />章节</h3>
        <nav aria-label="按章节筛选">
          <button :aria-pressed="chapter === null" @click="chapter = null">
            <GameIcon name="list" />全部章节
          </button>
          <button
            v-for="c in chapters"
            :key="c.id"
            :aria-pressed="chapter === c.id"
            :title="c.title"
            @click="chapter = c.id"
          >
            <span class="mark" :style="{ background: accent(c.order) }"></span>
            <span class="chapter-title">{{ c.title }}</span>
          </button>
        </nav>
      </div>
    </aside>
    <section class="cr-panel">
      <GamePanelHeader icon="book" title="本班作品展" :detail="room + ' · ' + result.total + ' 份作品'" />
      <div class="toolbar">
        <div class="cr-segments" role="group" aria-label="作品筛选">
          <button
            v-for="(item, i) in categories"
            :key="item.title"
            :aria-pressed="selected === i"
            @click="selected = i"
          >
            {{ item.title }}
          </button>
        </div>
        <label class="search">
          <GameIcon name="search" />
          <input
            v-model="query"
            type="search"
            aria-label="搜索作品、作者或知识点"
            placeholder="作品、作者或知识点"
            @keydown.esc.stop
          />
        </label>
        <select v-model="chapter" aria-label="章节">
          <option :value="null">全部章节</option>
          <option v-for="c in chapters" :key="c.id" :value="c.id">{{ c.title }}</option>
        </select>
      </div>
      <div ref="results" class="results">
        <p v-if="error" class="cr-hint">{{ error }} <button class="cr-icon" @click="reload">重试</button></p>
        <div v-else-if="visible.length" class="tiles">
          <article v-for="item in visible" :key="item.id" :style="{ '--accent': accent(item.chapter_order) }">
            <div class="cr-row">
              <small>{{ kinds[item.kind] }}题</small>
              <span v-if="item.featured" class="cr-tag amber"> <GameIcon name="star" />教师精选 </span>
            </div>
            <h3 :title="item.title">{{ item.title }}</h3>
            <small class="meta" :title="item.author + ' · ' + item.point">
              {{ item.author }} · {{ item.point }}
            </small>
            <div class="cr-row bottom">
              <small><GameIcon name="like" />{{ item.likes }} 人认可</small>
              <span v-if="item.own" class="cr-tag">我的作品</span>
              <button
                v-else
                :class="isAnswered(item) ? 'town-secondary' : 'town-primary'"
                @click="trial = item"
              >
                {{ isAnswered(item) ? "查看解析" : "试答" }}<GameIcon name="arrowRight" />
              </button>
            </div>
          </article>
        </div>
        <div v-else-if="!busy" class="cr-empty" role="status">
          {{ query || chapter || selected ? "没有符合条件的作品" : "这里暂时没有作品" }}
          <button v-if="query || chapter || selected" class="cr-icon" @click="reset">查看全部作品</button>
        </div>
      </div>
      <CreationPager v-model:page="page" :total="result.total" :size="24" />
    </section>
  </div>
  <QuestionTrial
    v-if="trial"
    :path="base + '/trial/' + trial.id"
    @close="trial = undefined"
    @answered="markAnswered"
  />
</template>
<script setup lang="ts">
import { computed, ref, watch } from "vue";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import GameIcon from "../../shared/GameIcon.vue";
import QuestionTrial from "./QuestionTrial.vue";
import { kinds, type Exhibit } from "./model";

import { useCreationPage } from "./useCreationPage";
import CreationPager from "./CreationPager.vue";
const props = defineProps<{ room: string; base: string }>();
const categories = [
  { title: "全部作品", icon: "grid" },
  { title: "教师精选", icon: "star" },
  { title: "获认可", icon: "like" },
  { title: "已试答", icon: "check" },
] as const;
const colors = ["#b88337", "#639887", "#7385b0", "#488baf", "#bd6043", "#9383b4"];
const accent = (order: number) => colors[Math.abs(order) % colors.length];
const selected = ref(0);
const chapter = ref<number | null>(null);
const query = ref("");
const trial = ref<Exhibit>();
const results = ref<HTMLElement>();
const answered = ref(new Set<string>());
const { result, page, error, busy, reload } = useCreationPage(
  props.base + "/gallery",
  () => ({
    category: String(selected.value),
    search: query.value.trim(),
    ...(chapter.value === null ? {} : { chapter: String(chapter.value) }),
  }),
  {
    items: [] as Exhibit[],
    page: 1,
    total: 0,
    counts: [] as number[],
    chapters: [] as { id: number; title: string; order: number }[],
  },
);
const chapters = computed(() => result.value.chapters);
const visible = computed(() => result.value.items);
function isAnswered(item: Exhibit) {
  return item.answered || answered.value.has(item.id);
}
function markAnswered() {
  if (trial.value) {
    answered.value.add(trial.value.id);
    reload();
  }
}
function reset() {
  selected.value = 0;
  chapter.value = null;
  query.value = "";
}
watch([selected, chapter, query, page], () => results.value?.scrollTo(0, 0));
</script>
<style scoped>
.exhibition {
  grid-template-columns: clamp(214px, 20%, 280px) minmax(0, 1fr);
}
.rail,
.results {
  min-height: 0;
  overflow: auto;
}
.rail {
  padding: 10px;
}
nav {
  display: grid;
  gap: 4px;
}
nav button,
.rail h3,
.bottom small {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: var(--game-label-size);
}
nav button {
  text-align: left;
  padding: 7px 10px;
  min-height: 42px;
  color: var(--game-ink);
  border: 1px solid transparent;
  background: transparent;
  border-radius: var(--game-control-radius);
  cursor: pointer;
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
nav small {
  margin-left: auto;
}
.rail h3 {
  margin: 14px 6px 8px;
  padding-top: 14px;
  border-top: 1px solid var(--game-line);
}
.rail svg,
.search svg {
  width: 16px;
  height: 16px;
  flex: none;
}
.chapter-title {
  overflow-wrap: anywhere;
}
.mark {
  flex: none;
  width: 8px;
  height: 8px;
  margin: 0 4px;
  transform: rotate(45deg);
  border-radius: 2px;
}
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 16px 12px;
  flex-wrap: wrap;
}
.toolbar select {
  display: none;
}
.cr-segments button {
  white-space: nowrap;
  padding: 0 11px;
}
.search {
  position: relative;
  min-width: 170px;
  max-width: 270px;
  flex: 1;
}
.search svg {
  position: absolute;
  left: 10px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--game-muted);
}
.exhibition .toolbar .search input {
  width: 100%;
  padding-left: 33px;
  height: 36px;
}
.results {
  padding: 0 16px 16px;
  flex: 1;
}
.tiles {
  display: grid;
  gap: 12px;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
}
article {
  min-width: 0;
  padding: 13px 14px 10px;
  border: 1px solid var(--game-line);
  border-top: 3px solid var(--accent);
  border-radius: var(--game-radius);
  background: var(--game-paper-raised);
}
article .cr-row {
  min-height: 24px;
  justify-content: space-between;
}
h3 {
  margin: 11px 0 6px;
  color: var(--game-forest);
  font-size: 1.0625rem;
}
article h3,
.meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  display: block;
}
.meta::before {
  content: "";
  display: inline-block;
  background: var(--accent);
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-right: 6px;
}
.bottom {
  margin-top: 13px;
  padding-top: 10px;
  border-top: 1px solid #e7dbbf;
}
.bottom small {
  gap: 5px;
}
.cr-empty {
  gap: 10px;
}
@media (max-width: 850px) {
  .exhibition aside {
    display: none;
  }
  .toolbar {
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    gap: 8px;
    padding: 10px;
  }
  .toolbar select {
    display: block;
    width: 100%;
    height: 36px;
  }
  .search {
    min-width: 0;
    max-width: none;
  }
  .cr-segments {
    grid-column: 1 / -1;
    overflow: auto;
  }
  .cr-segments button {
    padding: 0 4px;
    font-size: 0.8125rem;
  }
  .results {
    padding: 0 10px 10px;
  }
  .tiles {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 150px), 1fr));
    gap: 8px;
  }
  article {
    padding: 8px;
  }
  article h3 {
    font-size: 0.9375rem;
    margin: 7px 0;
  }
  article .cr-row {
    gap: 4px;
  }
  article .bottom {
    padding-top: 7px;
    margin-top: 9px;
  }
  article .bottom button {
    padding-inline: 7px;
    font-size: 0.8125rem;
  }
  article .cr-tag {
    font-size: 0.75rem;
  }
  .meta::before,
  article .bottom button svg {
    display: none;
  }
}
@media (pointer: coarse) {
  .toolbar .cr-segments button,
  .toolbar .search input,
  .toolbar select,
  .bottom button {
    min-height: 44px;
  }
}
</style>
