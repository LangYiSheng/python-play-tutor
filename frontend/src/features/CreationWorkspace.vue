<template>
  <section class="creation-root">
    <Teleport v-if="mounted" to="#creation-toolbar">
      <button v-if="!target.center && view !== 'works'" @click="show('works')">
        <GameIcon name="journal" />我的作品
      </button>
      <button v-if="!target.center && view !== 'gallery'" @click="show('gallery')">
        <GameIcon name="award" />本班作品展
      </button>
      <button v-if="view !== 'editor'" @click="start">
        <GameIcon :name="target.center ? 'compass' : 'practice'" />{{ target.center ? "去出题" : "写题" }}
      </button>
    </Teleport>
    <p v-if="loading" class="cr-empty cr-panel">正在读取创作记录…</p>
    <DraftEditor
      v-else-if="d && chapter && view === 'editor'"
      :key="id"
      :d="d"
      :chapter="chapter"
      :base="base"
      :room="room"
      :busy="sending"
      :message="message"
      :error="error"
      :note="works.find((w) => w.id === id)?.note || ''"
      :revising="!!works.find((w) => w.id === id)?.published"
      :awarded="awarded.includes(chapter.id)"
      @locate="locate"
      @submit="submit"
    />
    <template v-else>
      <div v-if="error" class="cr-hint" role="alert">
        {{ error }} <button class="cr-icon" @click="load(false)">重试</button>
      </div>
      <ClassExhibition v-if="view === 'gallery'" :room="room" :base="base" />
      <CreationShelf v-else :room="room" :base="base" :chapters="chapters" @resume="resume" />
    </template>
    <CreationDialog v-if="choosing" title="选择出题章节" @close="choosing = false">
      <p v-if="!chapters.length">完成一轮正式客观练习后，即可为该章出题。训练场不计入解锁。</p>
      <button
        v-for="c in chapters"
        :key="c.id"
        class="cr-answer"
        :disabled="!c.points.length"
        @click="begin(c)"
      >
        {{ c.title }}<small>{{ c.points.length }} 个知识点</small><GameIcon name="chevron" />
      </button>
    </CreationDialog>
  </section>
</template>
<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, onMounted } from "vue";
import { api, notify } from "../shared/api";
import { useSession } from "../shared/session";
import { randomUUID } from "../shared/uuid";
import { isMarketMap } from "../game/config/worldConfig";
import GameIcon from "../shared/GameIcon.vue";
import DraftEditor from "./creation/DraftEditor.vue";
import CreationDialog from "./creation/CreationDialog.vue";
import ClassExhibition from "./creation/ClassExhibition.vue";
import CreationShelf from "./creation/CreationShelf.vue";
import { states, type Work, type Chapter, type Draft } from "./creation/model";
const props = defineProps<{
  target: { center?: boolean; chapter?: number; draft?: string };
}>();
const mounted = ref(false);
onMounted(() => {
  mounted.value = true;
});
const session = useSession(),
  cid = session.classroomId,
  token = api.token(),
  base = "/creation/" + cid;
const room = computed(() => session.classes.find((c) => c.id === cid)?.name || "我的班级");
const view = ref<"works" | "gallery" | "editor">(props.target.center ? "works" : "gallery");
const chapters = ref<Chapter[]>([]),
  awarded = ref<number[]>([]),
  works = ref<Work[]>([]),
  ready = ref(false);
const choosing = ref(false),
  loading = ref(true),
  sending = ref(false),
  error = ref(""),
  message = ref("");
const d = ref<Draft>(),
  id = ref("");
const chapter = computed(() => chapters.value.find((c) => c.id === d.value?.chapter));
function travel(key: string) {
  if (isMarketMap(session.world?.player.map_key)) {
    session.open(null);
    queueMicrotask(() => session.open({ kind: "creation", draft: key }));
    return;
  }
  sessionStorage.setItem("create:" + session.user?.id + ":" + cid, key);
  session.guideTo("professor");
}
function locate() {
  const x = d.value,
    c = chapter.value;
  if (!x || !c) return;
  for (const r of c.points.find((p) => p.id === x.point)?.refs || []) {
    const file = c.docs.find((m) => m.refs[r] && (!x.citation || x.material === m.id));
    if (file) {
      x.material = file.id;
      x.page = file.refs[r]!;
      return;
    }
  }
}
function begin(c: Chapter) {
  if (!c.points.length) {
    notify("本章暂无可用知识点");
    return;
  }
  choosing.value = false;
  id.value = randomUUID();
  d.value = {
    chapter: c.id,
    point: c.points[0]!.id,
    material: c.docs[0]?.id ?? null,
    page: 1,
    citation: null,
    title: "",
    prompt: "",
    options: "\n\n\n",
    answer: "",
    explanation: "",
    kind: "single_choice",
  };
  locate();
  view.value = "editor";
}
function start() {
  if (loading.value) return;
  if (!ready.value) {
    void getStudio()
      .then(start)
      .catch((e) => (error.value = String(e)));
    return;
  }
  if (props.target.center) return travel("new");
  if (chapters.value.length === 1) begin(chapters.value[0]!);
  else choosing.value = true;
}
function resume(w: Work) {
  if (props.target.center) return travel(w.id);
  if (!chapters.value.some((c) => c.id === w.data.chapter)) {
    notify("原章节暂不可用，草稿仍保留");
    return;
  }
  works.value = [w];
  id.value = w.id;
  d.value = { ...w.data, options: w.data.options || "\n\n\n" };
  view.value = "editor";
}
let timer: ReturnType<typeof setTimeout> | undefined,
  queue = Promise.resolve(true),
  revision = 0;
let dirty = false;
let existing = false;
function hasQuestionContent(draft: Draft) {
  return [draft.title, draft.prompt, draft.options, draft.answer, draft.explanation].some(v => v.trim());
}
function flush() {
  clearTimeout(timer);
  timer = undefined;
  if (!d.value || !dirty) return queue;
  dirty = false;
  existing = true;
  const data = { ...d.value },
    key = id.value,
    version = revision;
  queue = queue.then(async () => {
    if (token !== api.token() || cid !== session.classroomId) return false;
    try {
      await api.put(base + "/draft/" + key, data);
      if (version === revision) {
        message.value = "已保存";
        error.value = "";
      }
      return true;
    } catch (e) {
      if (version === revision) {
        dirty = true;
        message.value = "未保存";
        error.value = String(e);
      }
      return false;
    }
  });
  return queue;
}
watch(
  d,
  (x, previous) => {
    clearTimeout(timer);
    timer = undefined;
    revision++;
    if (!x) return;
    error.value = "";
    if (x !== previous) {
      existing = works.value.some(w => w.id === id.value);
      dirty = false;
      message.value = existing ? "已保存" : "";
      return;
    }
    dirty = existing || hasQuestionContent(x);
    message.value = dirty ? "保存中…" : "";
    if (dirty) timer = setTimeout(flush, 500);
  },
  { deep: true, flush: "sync" },
);
onBeforeUnmount(() => {
  if (timer) void flush();
});
async function submit() {
  if (!d.value || sending.value) return;
  sending.value = true;
  error.value = "";
  try {
    if (!(await flush())) return;
    const result = await api.post<{ state: keyof typeof states }>(base + "/submit/" + id.value, {});
    notify(states[result.state]);
    d.value = undefined;
    view.value = "works";
    await load(false);
  } catch (e) {
    error.value = String(e);
  } finally {
    sending.value = false;
  }
}
async function show(next: "works" | "gallery") {
  if (sending.value || loading.value) return;
  if (d.value) {
    const version = revision;
    if (!(await flush()) || version !== revision) return;
  }
  d.value = undefined;
  view.value = next;
  await load(false);
}
async function getStudio() {
  const data = await api.get<{ chapters: Chapter[]; awarded: number[] }>(base + "/studio");
  awarded.value = data.awarded;
  chapters.value = data.chapters;
  ready.value = true;
}
async function load(initial: boolean) {
  loading.value = true;
  error.value = "";
  try {
    const target = initial && !props.target.center && (props.target.draft || props.target.chapter);
    if (view.value === "works" || target) await getStudio();
    if (target) {
      if (props.target.draft && props.target.draft !== "new") {
        const { items } = await api.get<{ items: Work[] }>(
          base + "/works?wid=" + encodeURIComponent(props.target.draft),
        );
        const w = items[0];
        if (w?.state === "draft" && !w.request) resume(w);
        else notify("草稿已变更，请到我的作品查看");
      } else {
        const current = chapters.value.find((c) => c.id === props.target.chapter);
        if (current?.points.length) begin(current);
        else if (props.target.chapter != null) {
          if (chapters.value.length) notify(current ? "本章暂无可用知识点" : "本章尚未解锁出题，可选择其他已完成章节");
          choosing.value = true;
        } else {
          loading.value = false;
          start();
        }
      }
    }
  } catch (e) {
    error.value = String(e);
  } finally {
    loading.value = false;
  }
}
void load(true);
</script>
<style>
.creation-root {
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  color: var(--game-ink);
  font-size: var(--game-body-size);
}
.creation-root .cr-layout {
  display: grid;
  min-height: 0;
  min-width: 0;
  flex: 1;
  grid-template-rows: minmax(0, 1fr);
  gap: var(--game-gap);
}
.creation-root .cr-panel {
  background: var(--game-paper);
  border-radius: var(--game-radius);
  border: 1px solid var(--game-line);
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  flex: 1;
}
.creation-root .cr-segments {
  display: flex;
  gap: 3px;
  background: #eae5d8;
  border: 1px solid var(--game-line);
  padding: 3px;
  border-radius: 8px;
}
.creation-root .cr-segments button {
  background: transparent;
  color: var(--game-ink);
  height: 29px;
  flex: 1;
  border: 1px solid transparent;
  border-radius: 6px;
  font-size: 0.875rem;
  cursor: pointer;
}
.creation-root .cr-segments button[aria-pressed="true"] {
  background: var(--game-paper-raised);
  border-color: var(--game-line);
  color: var(--game-forest);
  font-weight: 600;
}
.creation-root .cr-empty {
  display: grid;
  place-items: center;
  padding: 24px;
  color: var(--game-muted);
}
.creation-root button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
@media (max-width: 850px) {
  .creation-root .cr-layout {
    display: flex;
  }
  .workspace-creation .workspace-topbar {
    flex-wrap: wrap;
    gap: 4px;
  }
  .workspace-creation .workspace-actions {
    gap: 4px;
    flex-wrap: wrap;
  }
  .workspace-creation #creation-toolbar button {
    padding: 0 7px;
  }
  .workspace-creation #creation-toolbar svg {
    display: none;
  }
}
</style>
