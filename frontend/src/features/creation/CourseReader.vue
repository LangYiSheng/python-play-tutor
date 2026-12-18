<template>
  <section class="cr-panel reader">
    <GamePanelHeader
      icon="book"
      :title="doc?.title || '原课件'"
      :detail="chapter.title"
    />
    <div class="bar cr-row">
      <select
        v-if="chapter.docs.length > 1"
        :value="d.material ?? ''"
        aria-label="切换课件"
        @change="changeDoc"
      >
        <option v-for="file in chapter.docs" :key="file.id" :value="file.id">
          {{ file.title }}
        </option>
      </select>
      <button
        class="cr-icon"
        aria-label="上一页"
        :disabled="d.page <= 1"
        @click="jump(d.page - 1)"
      >
        <GameIcon name="chevronLeft" />
      </button>
      <input
        type="number"
        min="1"
        :max="count"
        v-model="pageInput"
        aria-label="跳页"
        @change="go"
        @keydown.enter.stop.prevent="go"
      />
      / {{ count }}
      <button
        class="cr-icon"
        aria-label="下一页"
        :disabled="d.page >= count"
        @click="jump(d.page + 1)"
      >
        <GameIcon name="chevron" />
      </button>
      <i />
      <button
        class="cr-icon"
        aria-label="缩小"
        @click="zoom = Math.max(60, zoom - 20)"
      >
        <GameIcon name="minus" />
      </button>
      <button class="cr-icon" title="还原缩放" @click="zoom = 100">
        {{ zoom }}%
      </button>
      <button
        class="cr-icon"
        aria-label="放大"
        @click="zoom = Math.min(240, zoom + 20)"
      >
        <GameIcon name="plus" />
      </button>
      <button
        class="cr-icon"
        aria-label="大图查看"
        :disabled="!url"
        @click="full = true"
      >
        <GameIcon name="maximize" />
      </button>
      <button
        class="cite"
        :class="d.citation === d.page ? 'town-secondary cr-on' : 'town-primary'"
        :disabled="!url"
        @click="cite"
      >
        <GameIcon name="bookmark" />{{
          d.citation === d.page ? "已引用本页" : "引用本页"
        }}
      </button>
    </div>
    <div class="page-image" :key="d.page">
      <img
        v-if="url"
        :src="url"
        :style="{
          width: zoom + '%',
          maxHeight: zoom === 100 ? '100%' : 'none',
        }"
        :alt="'课件第 ' + d.page + ' 页'"
      />
      <span v-else-if="doc && !failures.has(d.page)">正在载入课件…</span>
      <div v-else>
        课件暂不可用，仍可编辑草稿。<button
          v-if="doc"
          class="town-secondary"
          @click="retry"
        >
          重试
        </button>
      </div>
    </div>
    <div class="thumbs" v-if="doc">
      <button
        v-for="page in pages"
        :key="page"
        :class="{ current: d.page === page }"
        :aria-label="'查看第 ' + page + ' 页'"
        :aria-current="page === d.page ? 'page' : undefined"
        @click="jump(page)"
      >
        <img v-if="images.has(page)" :src="images.get(page)" alt="" /><GameIcon
          v-if="page === d.citation"
          name="bookmark"
        /><span>{{ page }}</span>
      </button>
    </div>
    <CreationDialog
      v-if="full"
      class="large-page"
      :title="'课件 · 第 ' + d.page + ' 页'"
      @close="full = false"
      ><img :src="url" alt="课件大图"
    /></CreationDialog>
  </section>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch, onUnmounted } from "vue";
import { api, notify } from "../../shared/api";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import GameIcon from "../../shared/GameIcon.vue";
import CreationDialog from "./CreationDialog.vue";
import { citeCurrentPage, type Chapter, type Draft } from "./model";
const props = defineProps<{ chapter: Chapter; d: Draft; base: string }>();
const d = props.d,
  zoom = ref(100),
  full = ref(false);
const doc = computed(() => props.chapter.docs.find((m) => m.id === d.material));
const count = computed(() => doc.value?.count || 1);
const images = reactive(new Map<number, string>()),
  failures = reactive(new Set<number>());
const url = computed(() => images.get(d.page));
const pages = computed(() => {
  const start = Math.max(1, Math.min(d.page - 2, count.value - 4));
  return Array.from({ length: Math.min(5, count.value) }, (_, i) => start + i);
});
function cite() {
  if (!citeCurrentPage(props.chapter, d)) notify("本页没有关联知识点，请核对所选知识点");
}
function jump(n: number) {
  d.page = Math.min(count.value, Math.max(1, Math.trunc(n) || 1));
}
// Image and thumbnail updates must not reset a page number being typed.
const pageInput = ref<number | string>(d.page);
watch(() => d.page, (page) => {
  pageInput.value = page;
});
function go() {
  jump(Number(pageInput.value));
  pageInput.value = d.page;
}
function changeDoc(e: Event) {
  d.material = Number((e.target as HTMLSelectElement).value);
  d.page = 1;
  d.citation = null;
}
let disposed = false;
const pending = new Map<number, AbortController>();
function release(p: number) {
  const u = images.get(p);
  if (u) URL.revokeObjectURL(u);
  images.delete(p);
  failures.delete(p);
  pending.get(p)?.abort();
  pending.delete(p);
}
function clear() {
  for (const p of [...images.keys(), ...pending.keys(), ...failures])
    release(p);
}
async function load(p: number) {
  if (
    disposed ||
    !doc.value ||
    images.has(p) ||
    pending.has(p) ||
    failures.has(p)
  )
    return;
  const c = new AbortController();
  pending.set(p, c);
  try {
    const blob = await api.blob(
      props.base + "/page/" + d.chapter + "/" + d.material + "/" + p,
      c.signal,
    );
    if (!c.signal.aborted) images.set(p, URL.createObjectURL(blob));
  } catch {
    if (!c.signal.aborted) failures.add(p);
  } finally {
    if (pending.get(p) === c) pending.delete(p);
  }
}
function retry() {
  failures.delete(d.page);
  void load(d.page);
}
watch(() => d.material, clear, { flush: "sync" });
watch(
  () => [d.material, d.page],
  async () => {
    const page = d.page,
      mid = d.material;
    for (const p of [...images.keys(), ...pending.keys()])
      if (!pages.value.includes(p)) release(p);
    await load(page);
    if (disposed || d.page !== page || d.material !== mid) return;
    const neighbors = pages.value
      .filter((p) => p !== page)
      .sort((a, b) => Math.abs(a - page) - Math.abs(b - page));
    for (let i = 0; i < neighbors.length; i += 2) {
      if (disposed || d.page !== page || d.material !== mid) return;
      await Promise.all(neighbors.slice(i, i + 2).map(load));
    }
  },
  { immediate: true },
);
onUnmounted(() => {
  disposed = true;
  clear();
});
</script>
<style scoped>
.bar {
  border-bottom: 1px solid var(--game-line);
  padding: 6px 12px;
  gap: 4px;
}
.bar select {
  max-width: 145px;
}
.bar i {
  border-left: 1px solid var(--game-line);
  height: 17px;
  margin: 0 5px;
}
.creation-root .bar input {
  min-height: 28px;
  width: 52px;
  height: 28px;
  padding: 2px;
  text-align: center;
  appearance: textfield;
}
.bar input::-webkit-inner-spin-button {
  appearance: none;
}
.cite {
  margin-left: auto;
}
.page-image {
  flex: 1;
  min-height: 0;
  background: #e8e3d8;
  display: flex;
  align-items: safe center;
  overflow: auto;
  padding: 16px;
}
.page-image > * {
  margin: auto;
}
.page-image img {
  display: block;
  height: auto;
  object-fit: contain;
  flex: none;
  max-width: none;
  filter: drop-shadow(0 1px 4px #0001);
}
.thumbs {
  display: flex;
  justify-content: center;
  gap: 12px;
  padding: 9px 12px;
  border-top: 1px solid var(--game-line);
  background: #f6efdf;
}
.thumbs button {
  flex: 1;
  min-width: 0;
  aspect-ratio: 1.58;
  max-width: min(155px, 19vh);
  position: relative;
  padding: 2px;
  border: 1px solid var(--game-line);
  border-radius: 6px;
  overflow: hidden;
  background: var(--game-paper-raised);
  cursor: pointer;
}
.thumbs img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.thumbs span {
  position: absolute;
  left: 0;
  bottom: 0;
  font-size: 11px;
  background: var(--game-forest);
  color: white;
  padding: 0 5px;
}
.thumbs svg {
  position: absolute;
  right: 4px;
  top: 3px;
  width: 15px;
  height: 16px;
  color: #905711;
  fill: #efb548;
}
.thumbs .current {
  border-color: #2c6854;
  box-shadow: 0 0 0 1px #2c6854;
}
.creation-modal.large-page {
  width: min(1100px, 96vw);
}
.large-page img {
  max-height: 76dvh;
  width: 100%;
  object-fit: contain;
}
@media (max-width: 850px) {
  .bar {
    padding: 4px;
    gap: 1px;
  }
  .page-image {
    padding: 6px;
  }
  .thumbs {
    gap: 6px;
    padding: 8px;
  }
  .bar .cr-icon {
    min-width: 26px;
    padding: 0 3px;
  }
  .bar .cite {
    padding-inline: 5px;
  }
}
</style>
