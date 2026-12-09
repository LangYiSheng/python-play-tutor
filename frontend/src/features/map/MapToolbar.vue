<template>
  <header class="map-toolbar" aria-label="地图工具栏">
    <div class="toolbar-left">
      <template v-if="view === 'region'">
        <button type="button" class="crumb-btn" disabled>
          <GameIcon name="map" />
          <span>青松郡</span>
        </button>
      </template>
      <template v-else>
        <button
          v-if="canOpenRegion"
          type="button"
          class="crumb-btn"
          title="切换到青松郡地区图"
          aria-label="返回青松郡地区图"
          @click="$emit('open-region')"
        >
          <GameIcon name="map" />
          <span>青松郡</span>
        </button>
        <span v-if="canOpenRegion" class="crumb-sep" aria-hidden="true">
          <GameIcon name="chevron" />
        </span>
        <span class="crumb-title" :title="townBreadcrumbTitle">{{ townBreadcrumbTitle }}</span>
        <span v-if="isPreview" class="preview-pill">预览</span>
      </template>
    </div>

    <div class="toolbar-center">
      <div v-if="view === 'region' && chapters.length" class="index-strip-wrap">
        <button
          v-if="stripOverflow"
          type="button"
          class="index-scroll-btn"
          aria-label="向左滚动章序"
          @click="scrollStrip(-120)"
        >
          <GameIcon name="chevronLeft" />
        </button>
        <div
          ref="stripEl"
          class="index-strip"
          :class="{ 'is-compact': chapters.length > 12 }"
          role="group"
          aria-label="章序快捷索引"
        >
          <button
            v-for="ch in chapters"
            :key="ch.id"
            type="button"
            class="idx-pill"
            :class="{
              'is-current': !inMarket && ch.id === currentChapterId,
              'is-done': ch.completed,
              'is-retry': ch.pendingRetry,
              'is-locked': !ch.unlocked,
              'is-selected': selectedTarget?.kind === 'chapter' && selectedTarget.id === ch.id,
            }"
            :title="`第 ${ch.order} 章 · ${ch.title}`"
            :aria-label="`定位第 ${ch.order} 章 ${ch.title}`"
            :aria-pressed="selectedTarget?.kind === 'chapter' && selectedTarget.id === ch.id"
            @click="$emit('select-chapter', ch.id)"
          >
            {{ ch.order }}
          </button>
          <span class="idx-sep" aria-hidden="true" />
          <button
            type="button"
            class="idx-pill idx-pill--market"
            :class="{
              'is-current': inMarket,
              'is-locked': !marketUnlocked,
              'is-selected': selectedTarget?.kind === 'market',
            }"
            title="松荫集 · 生活区"
            aria-label="定位松荫集"
            :aria-pressed="selectedTarget?.kind === 'market'"
            @click="$emit('select-market')"
          >
            集
          </button>
        </div>
        <button
          v-if="stripOverflow"
          type="button"
          class="index-scroll-btn"
          aria-label="向右滚动章序"
          @click="scrollStrip(120)"
        >
          <GameIcon name="chevron" />
        </button>
      </div>
      <template v-else-if="view === 'town' && !isViewingMarket && townStarChip">
        <span class="star-chip" :title="`本章星数 ${townStarChip}`">
          <GameIcon name="star" />
          <span>{{ townStarChip }}</span>
        </span>
      </template>
    </div>

    <div class="toolbar-right">
      <div class="zoom-group" role="group" aria-label="缩放控制">
        <button
          type="button"
          class="tb-icon-btn"
          aria-label="缩小地图"
          :disabled="!canZoomOut"
          @click="$emit('zoom', -1)"
        >
          <GameIcon name="minus" />
        </button>
        <span class="zoom-readout">{{ zoomLabel }}</span>
        <button
          type="button"
          class="tb-icon-btn"
          aria-label="放大地图"
          :disabled="!canZoomIn"
          @click="$emit('zoom', 1)"
        >
          <GameIcon name="plus" />
        </button>
      </div>
      <template v-if="view === 'region'">
        <button type="button" class="tb-btn" @click="$emit('fit-all')">
          <GameIcon name="maximize" />
          <span>适配全郡</span>
        </button>
        <button
          type="button"
          class="tb-btn"
          :disabled="!inMarket && currentChapterId == null"
          @click="$emit('focus-here')"
        >
          <GameIcon name="crosshair" />
          <span>所在地</span>
        </button>
      </template>
      <template v-else>
        <button v-if="isOutdoor" type="button" class="tb-btn" @click="$emit('fit-all')">
          <GameIcon name="maximize" />
          <span>{{ isViewingMarket ? "全图" : "全镇" }}</span>
        </button>
        <button
          type="button"
          class="tb-btn"
          :disabled="!hasPlayer"
          :title="hasPlayer ? '回到玩家当前位置' : '你不在当前预览的地图中'"
          @click="$emit('focus-here')"
        >
          <GameIcon name="crosshair" />
          <span>我的位置</span>
        </button>
      </template>
    </div>
  </header>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import type { MapTarget, MapViewKind, RegionChapterItem } from "./types";

const props = defineProps<{
  view: MapViewKind;
  chapters: readonly RegionChapterItem[];
  currentChapterId: number | null;
  selectedTarget: MapTarget | null;
  inMarket: boolean;
  marketUnlocked: boolean;
  isViewingMarket: boolean;
  canOpenRegion: boolean;
  townBreadcrumbTitle: string;
  isPreview: boolean;
  isOutdoor: boolean;
  townStarChip: string;
  zoomLabel: string;
  canZoomOut: boolean;
  canZoomIn: boolean;
  hasPlayer: boolean;
}>();

defineEmits<{
  "open-region": [];
  "select-chapter": [chapterId: number];
  "select-market": [];
  zoom: [delta: -1 | 1];
  "fit-all": [];
  "focus-here": [];
}>();

const stripEl = ref<HTMLElement>();
const stripOverflow = ref(false);
let ro: ResizeObserver | undefined;

function checkOverflow() {
  const el = stripEl.value;
  stripOverflow.value = Boolean(el && el.scrollWidth > el.clientWidth + 2);
}

function scrollStrip(dx: number) {
  if (!stripEl.value) return;
  stripEl.value.scrollLeft += dx;
}

watch(
  () => [props.view, props.chapters.length],
  () => {
    void nextTick(checkOverflow);
  },
);

watch(
  stripEl,
  (el) => {
    ro?.disconnect();
    if (el && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(checkOverflow);
      ro.observe(el);
    }
    checkOverflow();
  },
  { flush: "post" },
);

onBeforeUnmount(() => {
  ro?.disconnect();
});
</script>
