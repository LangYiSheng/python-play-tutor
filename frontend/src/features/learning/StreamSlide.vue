<template>
  <div ref="box" class="stream-slide" :style="{aspectRatio: ratio}">
    <button v-if="failed" class="town-secondary" @click="draw">加载失败，重新加载第 {{ page }} 页</button>
    <button v-else type="button" class="figure" :aria-label="`放大第 ${page} 页课件`" :disabled="!ready"
      @click="enlarge">
      <canvas ref="canvas" :aria-label="`第 ${page} 页`" role="img"></canvas>
      <span>放大</span>
    </button>
    <dialog ref="zoom" class="slide-zoom" :data-escape-layer="enlarged || undefined" @close="enlarged = false" @click="zoom?.close()" @keydown.esc.stop>
      <button type="button" aria-label="关闭放大课件" @click="zoom?.close()">关闭</button>
      <canvas ref="large" :aria-label="`第 ${page} 页放大课件`" role="img"></canvas>
    </dialog>
  </div>
</template>
<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
const props = defineProps<{ document: PDFDocumentProxy; page: number; initialRatio: number }>();
const emit = defineEmits<{ ready: [page: number, rendered: boolean] }>();
const box = ref<HTMLElement>();
const zoom = ref<HTMLDialogElement>();
const large = ref<HTMLCanvasElement>();
const canvas = ref<HTMLCanvasElement>();
const enlarged = ref(false);
const failed = ref(false);
const ready = ref(false);
const ratio = ref(props.initialRatio);
let task: RenderTask | undefined;
let observer: IntersectionObserver | undefined;
let generation = 0;

function release() {
  ++generation;
  task?.cancel();
  task = undefined;
  if (ready.value) emit("ready", props.page, false);
  ready.value = false;
  for (const surface of [canvas.value, large.value]) {
    if (surface) surface.width = surface.height = 0;
  }
}
async function draw() {
  const ticket = ++generation;
  failed.value = false;
  try {
    const pdfPage = await props.document.getPage(props.page);
    await nextTick();
    const target = canvas.value;
    if (!target || ticket !== generation) return;
    const raw = pdfPage.getViewport({ scale: 1 });
    ratio.value = raw.width / raw.height;
    const scale = Math.min(1600 / raw.width, 2200 / raw.height, Math.sqrt(3000000 / (raw.width * raw.height)));
    const view = pdfPage.getViewport({ scale });
    target.width = Math.ceil(view.width);
    target.height = Math.ceil(view.height);
    const context = target.getContext("2d");
    if (!context) throw Error();
    task = pdfPage.render({ canvasContext: context, viewport: view });
    await task.promise;
    if (ticket !== generation) return;
    ready.value = true;
    emit("ready", props.page, true);
  } catch {
    if (ticket === generation) failed.value = true;
  }
}
function enlarge() {
  if (!canvas.value || !large.value) return;
  large.value.width = canvas.value.width;
  large.value.height = canvas.value.height;
  large.value.getContext("2d")?.drawImage(canvas.value, 0, 0);
  enlarged.value = true;
  zoom.value?.showModal();
}
onMounted(() => {
  observer = new IntersectionObserver(([entry]) => {
    if (entry?.isIntersecting) void draw();
    else if (!zoom.value?.open) release();
  }, { root: box.value!.closest(".stream"), rootMargin: "480px 0px" });
  observer.observe(box.value!);
});
onBeforeUnmount(() => { observer?.disconnect(); release(); });
</script>
