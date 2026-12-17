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
      <GamePanelHeader
        :icon="gallery ? 'people' : 'journal'"
        :title="gallery ? room : categories[selected]?.title"
        :detail="gallery ? visible.length + ' 份作品' : room"
      />
      <div v-if="gallery" class="content">
        <div class="shelf-grid">
          <article v-for="g in visible" :key="g.id">
            <div class="cr-row">
              <span class="stamp"><GameIcon name="practice" /></span
              ><b>{{ g.title }}</b
              ><span v-if="g.featured" class="cr-tag amber"
                ><GameIcon name="star" />教师精选</span
              >
            </div>
            <small>{{ g.author }}　·　{{ g.point }}</small>
            <div class="cr-row bottom">
              <small class="cr-row"
                ><GameIcon name="like" />{{ g.likes }} 人认可</small
              >
              <span v-if="g.own" class="cr-tag">我的作品</span
              ><button v-else class="cr-icon" @click="trial = g">
                {{ g.answered ? "查看解析" : "试答"
                }}<GameIcon name="arrowRight" />
              </button>
            </div>
          </article>
        </div>
        <p v-if="!visible.length" class="cr-empty">这里暂时没有作品</p>
      </div>
      <div v-else class="content">
        <div class="cr-row income">
          <img class="cr-coin" :src="coin" alt="" />创作奖励
          <strong>{{ total }}</strong> 松果
          <button class="cr-icon" @click="ledger = true">
            <GameIcon name="list" />松果明细
          </button>
        </div>
        <template v-for="(group, index) in groups" :key="index">
          <h3 v-if="group.length" class="cr-row">
            <GameIcon :name="index ? 'publish' : 'practice'" />{{
              selected === 8 ? "待清理" : selected === 7 ? "归档作品" : index ? "已投稿" : "继续创作"
            }}
            <small>{{ group.length }} 份</small>
          </h3>
          <div v-if="group.length" class="shelf-grid">
            <article v-for="w in group" :key="w.id">
              <div class="cr-row">
                <span class="stamp"
                  ><GameIcon
                    :name="
                      w.data.kind === 'fill'
                        ? 'description'
                        : w.data.kind === 'boolean'
                          ? 'check'
                          : 'cases'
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
              <small v-if="w.request" class="cr-hint">{{ w.request === "remove" ? "等待教师确认下架" : w.request === "abandon" ? "等待教师确认放弃修订" : "补充说明已提交" }}{{ w.author_note ? " · " + w.author_note : "" }}</small>
              <small v-if="w.reply" class="cr-hint">教师回复 · {{ w.reply }}</small>
              <small v-if="w.expires" class="cr-hint">{{ new Date(w.expires).toLocaleString("zh-CN") }} 到期</small>
              <small v-else-if="w.returned && w.note" class="cr-hint">{{
                w.note
              }}</small>
              <small v-else-if="w.state === 'draft'"
                >{{
                  chapters.find((c) => c.id === w.data.chapter)?.title ||
                  "章节暂不可用"
                }}
                ·
                {{
                  w.data.citation
                    ? "引用第 " + w.data.citation + " 页"
                    : "尚未引用"
                }}</small
              >
              <small v-else-if="w.state === 'review'">等待教师复核</small>
              <small v-else class="cr-row"
                ><GameIcon name="like" />{{ w.stats.likes }}
                <img class="cr-coin" :src="coin" alt="松果" />{{
                  reward(w)
                }}</small
              >
              <div class="cr-row bottom">
                <button v-for="action in workActions(w)" :key="action" class="cr-icon work-action"
                  :class="{ destructive: action === 'delete' || action === 'purge' }"
                  @click="decision = {work:w, action}">
                  {{ action === 'delete' && w.returned ? "放弃投稿" : action === 'withdraw' && w.published ? "撤回修订" : actions[action] }}
                </button>
                <span v-if="w.stats.featured" class="cr-tag amber"
                  ><GameIcon name="star" />教师精选</span
                >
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
        </template>
        <p v-if="!groups.some((g) => g.length)" class="cr-empty">
          {{
            works.length
              ? "这个分类暂时没有作品"
              : chapters.length
                ? "还没有作品，去给同学出一道题吧。"
                : "完成一轮正式客观练习后，即可为该章出题。"
          }}
        </p>
      </div>
    </section>
  </div>
  <WorkDecision v-if="decision" v-bind="decision" :base="base" @close="decision = undefined"
    @changed="decision = undefined; emit('changed')" />
  <QuestionTrial
    v-if="trial"
    :path="base + '/trial/' + trial.id"
    @close="trial = undefined"
    @answered="markAnswered"
  />
  <CreationDialog
    v-if="detail"
    :title="detail.data.title"
    @close="detail = undefined"
  >
    <div class="cr-row">
      <span class="cr-tag">{{ states[status(detail)] }}</span
      >{{ point(detail) }}
      <span v-if="detail.stats.featured" class="cr-tag amber">教师精选</span>
    </div>
    <div class="summary">
      <span
        v-for="(val, name) in {
          有效作答: detail.stats.reach + ' 人',
          正确率:
            detail.stats.accuracy === null ? '—' : detail.stats.accuracy + '%',
          同学认可: detail.stats.likes + ' 人',
          创作奖励: reward(detail) + ' 松果',
        }"
        :key="name"
        ><small>{{ name }}</small
        ><b>{{ val }}</b></span
      >
    </div>
    <div v-if="detail.stats.reasons.length" class="cr-row">
      <span
        v-for="r in new Set(detail.stats.reasons)"
        :key="r"
        class="cr-tag green"
        >{{ r }} ×
        {{ detail.stats.reasons.filter((v) => v === r).length }}</span
      >
    </div>
    <h3>{{ detail.data.prompt }}</h3>
    <p v-for="(o, i) in options(detail.data)" :key="i">
      {{ String.fromCharCode(i + 65) }}　{{ o }}
    </p>
    <div class="cr-hint">
      <b>答案　{{ detail.data.answer }}</b>
      <p>{{ detail.data.explanation }}</p>
    </div>
  </CreationDialog>
  <CreationDialog v-if="ledger" title="创作松果明细" @close="ledger = false">
    <div class="cr-row income">
      <img class="cr-coin" :src="coin" alt="" />累计获得 {{ total }} 松果
    </div>
    <template v-for="w in works" :key="w.id"
      ><h3 v-if="reward(w)">{{ w.data.title }}</h3>
      <div v-for="(c, i) in w.stats.ledger" :key="i" class="cr-row ledger">
        {{
          c.kind === "adoption"
            ? "采纳奖励"
            : c.kind === "featured"
              ? "教师精选"
              : "同学认可"
        }}<b>+{{ c.amount }}</b>
      </div>
    </template>
  </CreationDialog>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import GameIcon from "../../shared/GameIcon.vue";
import CreationDialog from "./CreationDialog.vue";
import QuestionTrial from "./QuestionTrial.vue";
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
  type Exhibit,
} from "./model";
const props = defineProps<{
  room: string;
  gallery: boolean;
  works: Work[];
  chapters: Chapter[];
  items: Exhibit[];
  base: string;
}>();
const emit = defineEmits<{ resume: [w: Work]; changed: [] }>();
const decision = ref<{work: Work; action: AuthorAction}>();
const selected = ref(0),
  detail = ref<Work>(),
  trial = ref<Exhibit>(),
  ledger = ref(false);
const coin = "/assets/pixel/props/market/pinecone_coin.png";
const reward = (w: Work) => w.stats.ledger.reduce((n, c) => n + c.amount, 0);
const total = computed(() => props.works.reduce((n, w) => n + reward(w), 0));
function point(w: Work) {
  return (
    props.chapters
      .find((c) => c.id === w.data.chapter)
      ?.points.find((p) => p.id === w.data.point)?.title || "原知识点暂不可用"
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
const tabs = ["新作品", "教师精选", "获认可"];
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
const exhibitIcons = ["clock", "star", "like"] as const;
const lists = computed(() => [
  props.items,
  props.items.filter((x) => x.featured),
  props.items.filter((x) => x.likes).sort((a, b) => b.likes - a.likes),
]);
const visible = computed(() => lists.value[selected.value] || []);
function matches(w: Work, key: string | undefined) {
  return key === "all" ? !["trash", "archived"].includes(w.state) : status(w) === key;
}
const categories = computed(() =>
  props.gallery
    ? tabs.map((title, i) => ({
        title,
        icon: exhibitIcons[i]!,
        count: lists.value[i]!.length,
      }))
    : workKeys
        .map((key, i) => ({
          title: key === "all" ? "全部作品" : states[key],
          icon: icons[i]!,
          count: props.works.filter((w) => matches(w, key))
            .length,
        }))
        .filter((x, i) => workKeys[i] !== "preview" || x.count),
);
const groups = computed(() => {
  const key = workKeys[selected.value];
  const list = props.works.filter((w) => matches(w, key));
  return [
    list.filter((w) => w.state === "draft"),
    list.filter((w) => w.state !== "draft"),
  ];
});
function markAnswered() {
  if (trial.value) trial.value.answered = true;
}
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
.shelf button:last-child,
.cr-row > .cr-tag,
.income button,
.ledger b {
  margin-left: auto;
}
.rail nav button {
  margin-left: 0;
}
.content {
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
.shelf article .bottom { flex-wrap: wrap; }
.shelf .work-action { font-size: .8125rem; }
.shelf .destructive { color: #953b28; }
.shelf article { min-width: 0; overflow-wrap: anywhere; }
.shelf .bottom > :last-child:not(.work-action) { margin-left: auto; }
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
  .rail {
    flex: none;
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
