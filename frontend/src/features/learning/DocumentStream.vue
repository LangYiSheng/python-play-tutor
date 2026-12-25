<template>
  <div ref="stream" class="stream" role="region" aria-label="连续图文阅读" tabindex="0" @scroll.passive="onScroll">
    <template v-if="ratio">
      <article v-for="item in items" :key="item.key" :data-flow="item.key" :class="['stream-' + item.kind, { here: item.key === active }]">
        <div v-if="item.kind === 'slide'" class="folio" :data-n="item.pageNo">
          <header class="page-head">
            <span>第 {{ item.pageNo }} 页</span>
            <h3>{{ item.title }}</h3>
            <button v-if="reader.playable.includes(item.pageNo)" class="listen" @click="reader.listen(item.pageNo)">
              <GameIcon name="play" />听讲解
              <time v-if="item.timeSeconds !== undefined">{{ lectureStamp(item.timeSeconds + (reader.lastPosition.get(item.pageNo) ?? 0)) }}</time>
            </button>
          </header>
          <StreamSlide :document="document" :page="item.pageNo" :initial-ratio="ratio" @ready="pageRendered" />
          <div v-if="reader.scripts[item.pageNo]?.trim()" class="article-text">
            <div class="text-head"><GameIcon name="journal" />本页讲稿</div>
            <div class="script-body"><p v-for="(paragraph, index) in paragraphs(reader.scripts[item.pageNo]!)" :key="index">{{ paragraph }}</p></div>
          </div>
        </div>
        <div v-else-if="item.kind === 'exercise'" class="inline-practice"
          @pointerdown.capture="!item.progress.all_correct && openExercise(item)" @focusin="!item.progress.all_correct && openExercise(item)">
          <slot v-if="!item.progress.all_correct || opened.has(item.pageId)" name="exercise" :item="item" />
          <button v-else class="exercise-link" :aria-expanded="false" @click="openExercise(item)">
            <GameIcon name="practice" /><strong>随堂练习</strong><span>{{ item.knowledgePointTitle || item.title }}</span>
            <small><GameIcon name="check" />全部答对</small><GameIcon name="chevronDown" />
          </button>
        </div>
        <div v-else class="report-stage"><slot name="summary" /></div>
      </article>
    </template>
  </div>
</template>
<script setup lang="ts">
import type { ReadingQuote } from "../../shared/assistantState";
import { onBeforeUnmount, onMounted, ref, watch, nextTick } from "vue";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { FlowKey, LessonFlowItem, LessonFlowExerciseItem } from "./useLessonFlow";
import { lectureStamp } from "../../shared/lectureTimeline";
import { useLessonReader } from "./lessonReader";
import GameIcon from "../../shared/GameIcon.vue";
import StreamSlide from "./StreamSlide.vue";

const props = defineProps<{ document: PDFDocumentProxy; items: LessonFlowItem[]; active: FlowKey }>();
const emit = defineEmits<{ ready: [page: number | null] }>();
const reader = useLessonReader()!;
const stream = ref<HTMLElement>();
const opened = ref(new Set<number>());
const rendered = new Set<number>();
const ratio = ref<number>();
let frame = 0;
let internal: FlowKey | undefined;
let jumpedTop = -1;
let pinned = true;
let resize: ResizeObserver | undefined;

function paragraphs(text: string) {
  // Keep every character so that DOM text offsets match the approved script.
  const result: string[] = [];
  let line = "";
  for (const sentence of text.split(/(?<=[。！？\n])/u)) {
    if (line.endsWith("\n") || (line.length > 34 && line.length + sentence.length > 96)) {
      result.push(line);
      line = "";
    }
    line += sentence;
  }
  if (line) result.push(line);
  return result;
}

function publishReady() {
  const page = Number(props.active.split(":")[1]);
  emit("ready", props.active.startsWith("slide:") && rendered.has(page) ? page : null);
}
function pageRendered(page: number, ready: boolean) {
  if (ready) rendered.add(page);
  else rendered.delete(page);
  if (props.active === `slide:${page}`) publishReady();
}
function activate(key: FlowKey) {
  if (key === props.active) return;
  internal = key;
  if (!reader.navigate(key)) internal = undefined;
}
function openExercise(item: LessonFlowExerciseItem) {
  opened.value.add(item.pageId);
  activate(item.key);
}
function onScroll() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    const root = stream.value;
    if (!root || !root.clientHeight || Math.abs(root.scrollTop - jumpedTop) < 1) return;
    pinned = false;
    jumpedTop = -1;
    const threshold = root.scrollTop + Math.min(root.clientHeight * .32, 245);
    const bottom = root.scrollTop + root.clientHeight >= root.scrollHeight - 2;
    const nodes = Array.from(root.querySelectorAll<HTMLElement>(":scope > article"));
    const node = bottom ? nodes.at(-1) : nodes.reverse().find(n => n.offsetTop <= threshold);
    const key = node?.dataset.flow as FlowKey | undefined;
    if (key) activate(key);
  });
}

function findRange(quote: ReadingQuote) {
  const root = stream.value?.querySelector<HTMLElement>(`[data-flow="slide:${quote.page_no}"]`);
  if (!root) return;
  const body = root.querySelector(".script-body");
  if (!body) return;
  const chars = Array.from(body.textContent || "");
  if (chars.slice(quote.start_offset, quote.end_offset).join("") !== quote.text) return;
  const range = document.createRange();
  const start = chars.slice(0, quote.start_offset).join("").length;
  const end = start + quote.text.length;
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let offset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const next = offset + (node.textContent?.length ?? 0);
    if (offset <= start && start < next) range.setStart(node, start - offset);
    if (offset < end && end <= next) {
      range.setEnd(node, end - offset);
      break;
    }
    offset = next;
  }
  if (range.toString() !== quote.text) return;
  return range;
}
function highlight() {
  const target = reader.locate && findRange(reader.locate);
  const ranges = reader.draftQuotes.map(findRange).filter((r): r is Range => !!r);
  if (target) ranges.push(target);
  if (globalThis.CSS?.highlights && typeof globalThis.Highlight === "function") {
    if (ranges.length) CSS.highlights.set("quoted-script", new globalThis.Highlight(...ranges));
    else CSS.highlights.delete("quoted-script");
  }
  return target;
}
async function position() {
  await nextTick();
  const root = stream.value;
  const target = root?.querySelector<HTMLElement>(`[data-flow="${props.active}"]`);
  if (!target || !root) return;
  cancelAnimationFrame(frame);
  const range = highlight();
  const top = reader.locate && range
    ? range.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - root.clientHeight * .4
    : target.offsetTop - (props.active.startsWith("exercise:") ? 48 : 0);
  pinned = true;
  root.scrollTop = Math.max(0, top);
  jumpedTop = root.scrollTop;
  publishReady();
}
watch(() => props.active, (key) => {
  if (key.startsWith("exercise:") && internal !== key) opened.value.add(Number(key.split(":")[1]));
  if (reader.locate && key !== `slide:${reader.locate.page_no}`) reader.locate = null;
  const fromScroll = internal === key;
  internal = undefined;
  publishReady();
  if (!fromScroll) void position();
  else highlight();
});
watch(() => reader.draftQuotes, () => {
  reader.locate = null;
  highlight();
}, { flush: "post" });
watch(() => reader.jump, () => {
  if (props.active.startsWith("exercise:")) opened.value.add(Number(props.active.split(":")[1]));
  void position();
});
// A late manifest or exercise list can add content above the restored position.
watch([() => reader.scripts, () => props.items.map(i => i.key).join("|")], () => {
  if (pinned) void position();
});
onMounted(async () => {
  if (props.active.startsWith("exercise:")) opened.value.add(Number(props.active.split(":")[1]));
  try {
    const page = await props.document.getPage(reader.current);
    const view = page.getViewport({ scale: 1 });
    ratio.value = view.width / view.height;
  } catch {
    ratio.value = 16 / 9;
  }
  await position();
  if (!stream.value) return;
  let width = stream.value.clientWidth;
  resize = new ResizeObserver(() => {
    const current = stream.value?.clientWidth;
    if (!current || width === current) return;
    width = current;
    void position();
  });
  resize.observe(stream.value);
});
onBeforeUnmount(() => {
  resize?.disconnect();
  cancelAnimationFrame(frame);
  globalThis.CSS?.highlights?.delete("quoted-script");
  emit("ready", null);
});
</script>
