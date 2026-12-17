<template>
  <section class="studio">
    <header>
      <button class="town-secondary" @click="home()">我的作品</button>
      <button v-if="target.center" class="primary" @click="travel('new')">
        去出题
      </button>
      <template v-else-if="!d">
        <button
          v-for="c in chapters"
          :key="c.id"
          class="primary"
          @click="begin(c)"
        >
          写题 · {{ c.title }}
        </button> </template
      ><span role="status">{{ status }}</span>
    </header>
    <template v-if="!d">
      <section v-if="!target.center" class="gallery">
        <header>
          <strong>本班作品展</strong>
          <button
            v-for="k in ['教师精选', '新作品', '获认可']"
            :key="k"
            :aria-pressed="sort === k"
            @click="sort = k"
          >
            {{ k }}
          </button>
        </header>
        <p>试答不计星。查看过的作品不再用于你的正式抽题。</p>
        <article v-for="g in visible" :key="g.id">
          <strong>{{ g.title }}</strong
          ><span
            >{{ g.author }} · {{ g.point }} · {{ g.likes }} 人认可
            {{ g.featured ? "★ 教师精选" : "" }}</span
          >
          <button v-if="!g.own" @click="attempt(g.id)">试答</button>
          <div v-if="opened === g.id && question" style="width: 100%">
            <p>{{ question.prompt }}</p>
            <p v-for="opt in question.options" :key="opt">{{ opt }}</p>
            <template v-if="question.correct == null"
              ><input
                v-model="response"
                placeholder="选项原文，判断填对或错"
              /><button @click="attempt(g.id, response)">
                提交试答
              </button></template
            >
            <p v-else>
              {{ question.correct ? "答对了" : "再想一想" }} ·
              {{ question.answer }} · {{ question.explanation }}
            </p>
          </div>
        </article>
      </section>
      <p v-if="!chapters.length">
        完成一轮正式客观练习后即可为该章出题。训练场不计入解锁。
      </p>
      <article v-for="w in works" :key="w.id">
        <span>{{ states[w.state] }}</span
        ><strong>{{ w.data.title || "未命名题目" }}</strong>
        <button
          v-if="w.state === 'draft'"
          class="town-secondary"
          @click="target.center ? travel(w.id) : resume(w)"
        >
          续写
        </button>
        <span v-if="w.state !== 'draft'"
          >{{ w.stats.reach }} 人作答 · 正确率
          {{ w.stats.accuracy == null ? "—" : w.stats.accuracy + "%" }} ·
          {{ w.stats.likes }} 人认可
          {{ w.stats.featured ? "★ 教师精选" : "" }}</span
        >
        <details>
          <summary>作品详情</summary>
          {{ w.data.prompt }} · {{ w.data.answer }} · {{ w.data.explanation }}
          <p>反馈 · {{ w.stats.reasons.join("、") || "暂无" }}</p>
          <p v-for="(l, i) in w.stats.ledger" :key="i">
            {{
              l.kind === "featured"
                ? "精选"
                : l.kind === "adoption"
                  ? "采纳"
                  : "同学认可"
            }}
            +{{ l.amount }} 松果
          </p>
        </details>
      </article>
    </template>
    <template v-else>
      <button class="switch" @click="reading = !reading">
        {{ reading ? "编辑题目" : "查看课件" }}
      </button>
      <div class="spread" :class="{ reading }">
        <article>
          <header>
            <select
              v-model="d.material"
              @change="
                d.page = 1;
                d.citation = null;
              "
            >
              <option v-for="m in chapter?.docs" :key="m.id" :value="m.id">
                {{ m.title }}
              </option>
            </select>
            <button :disabled="d.page <= 1" @click="d.page--">上页</button>
            <input
              type="number"
              min="1"
              :max="doc?.count"
              :value="d.page"
              @change="
                d.page = Math.min(
                  doc?.count || 1,
                  Math.max(
                    1,
                    Number(($event.target as HTMLInputElement).value) || 1,
                  ),
                )
              "
            />
            / {{ doc?.count }}
            <button :disabled="d.page >= (doc?.count || 1)" @click="d.page++">
              下页
            </button>
            <input
              aria-label="缩放"
              type="range"
              min="75"
              max="250"
              v-model="zoom"
            />
            <button :disabled="!image" @click="d.citation = d.page">
              引用本页
            </button>
          </header>
          <div class="paper">
            <img
              v-if="image"
              :src="image"
              :style="{ width: zoom + '%' }"
              alt="原课件页面"
            />
            <p v-else>
              {{ loading ? "正在加载课件" : "课件暂不可用，仍可编辑草稿" }}
            </p>
          </div>
        </article>
        <article>
          <header>
            <button class="primary" :disabled="sending" @click="send">
              {{ sending ? "审核中…" : "投稿审核" }}</button
            ><button
              @click="
                preview = !preview;
                trial = '';
              "
            >
              {{ preview ? "继续编辑" : "试答预览" }}
            </button>
            <button
              v-if="d.citation"
              @click="
                d.page = d.citation;
                reading = true;
              "
            >
              已引用第 {{ d.citation }} 页 ↗
            </button>
          </header>
          <template v-if="preview"
            ><h3>{{ d.title }}</h3>
            <p>{{ d.prompt }}</p>
            <button
              v-for="opt in d.kind === 'boolean'
                ? ['对', '错']
                : d.kind.includes('choice')
                  ? d.options.split('\n').filter(Boolean)
                  : []"
              :key="opt"
              @click="pick(opt)"
            >
              {{ opt }}
            </button>
            <input v-model="trial" placeholder="输入答案" />
            <p v-if="trial">
              {{
                (
                  d.kind === "multiple_choice"
                    ? trial
                        .split(/[,，]/)
                        .map((x) => x.trim())
                        .sort()
                        .join(",") ===
                      d.answer
                        .split(/[,，]/)
                        .map((x) => x.trim())
                        .sort()
                        .join(",")
                    : trial.trim() === d.answer.trim()
                )
                  ? "答对了"
                  : "再想想"
              }}
              · {{ d.explanation }}
            </p></template
          >
          <template v-else>
            <label
              >知识点<select v-model="d.point" @change="locate">
                <option v-for="k in chapter?.points" :value="k.id" :key="k.id">
                  {{ k.title }}
                </option>
              </select></label
            >
            <label
              >题型<select v-model="d.kind">
                <option v-for="(name, k) in kinds" :value="k" :key="k">
                  {{ name }}
                </option>
              </select></label
            >
            <label
              >标题<input
                maxlength="80"
                v-model="d.title"
                placeholder="用一句话介绍考点"
            /></label>
            <label>题干<textarea maxlength="2000" v-model="d.prompt" /></label>
            <label v-if="d.kind.includes('choice')"
              >选项，每行一项<textarea maxlength="1600" v-model="d.options" />
            </label>
            <label
              >答案<input
                maxlength="500"
                v-model="d.answer"
                placeholder="填写选项原文，多选用逗号分隔，判断填对或错"
            /></label>
            <label
              >解析<textarea maxlength="2000" v-model="d.explanation" />
            </label>
          </template>
        </article></div
    ></template>
  </section>
</template>
<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from "vue";
import { api } from "../shared/api";
import { useSession } from "../shared/session";
import { isMarketMap } from "../game/config/worldConfig";
const props = defineProps<{
  target: { center?: boolean; chapter?: number; draft?: string };
}>();
const session = useSession(),
  base = "/creation/" + session.classroomId;
type Item = {
  id: string;
  title: string;
  point: string;
  likes: number;
  featured: boolean;
  own: boolean;
  author: string;
};
type Trial = {
  prompt: string;
  options: string[];
  correct?: boolean;
  explanation?: string;
  answer?: string;
};
const gallery = ref<Item[]>([]),
  sort = ref("新作品"),
  response = ref(""),
  opened = ref(""),
  question = ref<Trial>();
const visible = computed(() =>
  sort.value === "教师精选"
    ? gallery.value.filter((g) => g.featured)
    : sort.value === "获认可"
      ? gallery.value.filter((g) => g.likes).sort((a, b) => b.likes - a.likes)
      : gallery.value,
);
async function attempt(key: string, answer?: string) {
  try {
    question.value = await api.post<Trial>(base + "/trial/" + key, { answer });
    opened.value = key;
    response.value = "";
  } catch (e) {
    status.value = String(e);
  }
}
const states: Record<string, string> = {
  draft: "草稿",
  review: "待教师复核",
  accepted: "已采纳",
  paused: "暂停投放",
  preview: "体验投稿",
};
const sending = ref(false);
async function send() {
  if (sending.value) return;
  sending.value = true;
  try {
    await flush();
    if (status.value.startsWith("未保存")) return;
    const result = await api.post<{ state: string }>(
      base + "/submit/" + id.value,
      {},
    );
    d.value = undefined;
    status.value = states[result.state] || "";
    await home();
  } catch (e) {
    status.value = String(e);
  } finally {
    sending.value = false;
  }
}
const kinds = {
  single_choice: "单选",
  multiple_choice: "多选",
  boolean: "判断",
  fill: "填空",
};
type Chapter = {
  id: number;
  title: string;
  points: { id: number; title: string; refs: number[] }[];
  docs: {
    id: number;
    title: string;
    count: number;
    refs: Record<string, number>;
  }[];
};
type Data = {
  chapter: number;
  point: number;
  material: number | null;
  page: number;
  citation: number | null;
  title: string;
  prompt: string;
  kind: string;
  options: string;
  answer: string;
  explanation: string;
};
type Work = {
  stats: {
    reach: number;
    accuracy: number | null;
    likes: number;
    reasons: string[];
    featured: boolean;
    ledger: { kind: string; amount: number }[];
  };
  id: string;
  data: Data;
  state: string;
};
const chapters = ref<Chapter[]>([]),
  works = ref<Work[]>([]),
  d = ref<Data>(),
  id = ref(""),
  status = ref(""),
  preview = ref(false),
  reading = ref(false),
  trial = ref(""),
  zoom = ref(100),
  image = ref(""),
  loading = ref(false);
const chapter = computed(() =>
    chapters.value.find((c) => c.id === d.value?.chapter),
  ),
  doc = computed(() =>
    chapter.value?.docs.find((m) => m.id === d.value?.material),
  );
function pick(opt: string) {
  if (d.value?.kind !== "multiple_choice") {
    trial.value = opt;
    return;
  }
  const chosen = new Set(trial.value.split(",").filter(Boolean));
  if (chosen.has(opt)) chosen.delete(opt);
  else chosen.add(opt);
  trial.value = [...chosen].join(",");
}
function travel(key: string) {
  if (isMarketMap(session.world?.player.map_key)) {
    session.open(null);
    queueMicrotask(() => session.open({ kind: "creation", draft: key }));
    return;
  }
  sessionStorage.setItem(
    "create:" + session.user?.id + ":" + session.classroomId,
    key,
  );
  session.guideTo("professor");
}
function locate() {
  const x = d.value,
    c = chapter.value;
  if (!x || !c) return;
  for (const r of c.points.find((p) => p.id === x.point)?.refs || []) {
    const m = c.docs.find((m) => m.refs[r]);
    if (m && (!x.citation || m.id === x.material)) {
      x.material = m.id;
      x.page = m.refs[r]!;
      return;
    }
  }
}
function begin(c: Chapter) {
  if (!c.points.length) {
    status.value = "本章暂无可用知识点";
    return;
  }
  id.value = crypto.randomUUID();
  d.value = {
    chapter: c.id,
    point: c.points[0]!.id,
    material: c.docs[0]?.id ?? null,
    page: 1,
    citation: null,
    title: "",
    prompt: "",
    options: "",
    answer: "",
    explanation: "",
    kind: "single_choice",
  };
  locate();
}
function resume(w: Work) {
  id.value = w.id;
  d.value = { ...w.data };
}
let queue = Promise.resolve(),
  timer: ReturnType<typeof setTimeout> | undefined;
function flush() {
  clearTimeout(timer);
  timer = undefined;
  if (!d.value) return queue;
  const data = { ...d.value },
    key = id.value;
  queue = queue.then(async () => {
    try {
      await api.put(base + "/draft/" + key, data);
      status.value = "已保存";
    } catch (e) {
      status.value = "未保存 " + String(e);
    }
  });
  return queue;
}
watch(
  d,
  (x) => {
    if (x) {
      status.value = "保存中…";
      clearTimeout(timer);
      timer = setTimeout(flush, 450);
    }
  },
  { deep: true },
);
watch(
  () => [d.value?.page, d.value?.material, d.value?.chapter],
  async (_, __, cleanup) => {
    let active = true;
    cleanup(() => {
      active = false;
      if (image.value) URL.revokeObjectURL(image.value);
    });
    image.value = "";
    loading.value = false;
    const x = d.value;
    if (!x?.material) return;
    loading.value = true;
    try {
      const blob = await api.blob(
        base + "/page/" + x.chapter + "/" + x.material + "/" + x.page,
      );
      if (active) image.value = URL.createObjectURL(blob);
    } catch {
    } finally {
      if (active) loading.value = false;
    }
  },
);
onUnmounted(() => {
  if (timer) void flush();
});
async function home(initial = false) {
  if (d.value) {
    await flush();
    if (status.value.startsWith("未保存")) return;
  }
  d.value = undefined;
  preview.value = false;
  try {
    const data = await api.get<{ works: Work[]; chapters: Chapter[] }>(
      base + "/studio",
    );
    if (!props.target.center)
      gallery.value = await api.get<Item[]>(base + "/gallery");
    works.value = data.works;
    chapters.value = data.chapters;
    if (initial && !props.target.center) {
      const w = works.value.find(
        (w) => w.id === props.target.draft && w.state === "draft",
      );
      const c = chapters.value.find((c) => c.id === props.target.chapter);
      if (w) resume(w);
      else if (c) begin(c);
    }
  } catch (e) {
    status.value = String(e);
  }
}
void home(true);
</script>
<style scoped>
.studio > header,
.studio > p {
  color: #fff5df;
  margin-bottom: 12px;
}
.studio > header button {
  color: #403429;
  background: #fffaed;
}
.spread textarea {
  resize: vertical;
}
.studio {
  height: 100%;
  overflow: auto;
  padding: 14px;
  color: #473926;
}
header,
article {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  align-items: center;
}
article {
  background: #fff8e6;
  border: 2px solid #c5a477;
  border-radius: 14px;
  padding: 14px;
  margin-top: 12px;
  min-width: 0;
}
.spread {
  display: grid;
  grid-template-columns: 55fr 45fr;
  gap: 14px;
  height: 88%;
}
.spread article {
  display: block;
  overflow: auto;
}
.paper {
  overflow: auto;
  background: #283e39;
  margin-top: 14px;
  color: white;
  padding: 8px;
}
.paper img {
  max-width: none;
  display: block;
}
label {
  display: grid;
  gap: 4px;
  margin-top: 10px;
}
input,
select,
textarea,
button {
  background: white;
  color: #433721;
  border: 1px solid #bca377;
  border-radius: 7px;
  padding: 7px;
  min-width: 0;
}
button {
  cursor: pointer;
}
button[aria-pressed="true"] {
  background: #225c46;
  color: white;
}
.gallery {
  padding: 12px;
  background: #efe3c6;
  border-radius: 12px;
}
textarea {
  min-height: 74px;
}
input[type="number"] {
  width: 58px;
}
input[type="range"] {
  width: 85px;
}
p {
  white-space: pre-wrap;
}
.switch {
  display: none;
}
@media (max-width: 850px) {
  .spread {
    display: block;
  }
  .switch {
    display: block;
  }
  .reading article:last-child,
  .spread:not(.reading) article:first-child {
    display: none;
  }
}
</style>
