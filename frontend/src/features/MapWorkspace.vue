<template>
  <section class="map-workspace" aria-label="小镇地图">
    <div class="map-layout">
      <div class="map-main">
        <div v-if="chapterOptions.length" class="map-chapter-picker">
          <div class="map-picker-control">
            <GameIcon name="compass" class="map-picker-icon" />
            <GameSelect
              v-model="selectedChapterId"
              :options="chapterOptions"
              aria-label="查看章节地图"
            />
          </div>
          <div class="map-preview-meta">
            <span class="map-preview-region" :class="{ 'is-cross-chapter': otherChapter }">
              <GameIcon v-if="otherChapter" :name="selectedChapterUnlocked ? 'star' : 'lock'" />
              <span>{{ previewRegionLabel }}</span>
            </span>
          </div>
        </div>
        <div
          ref="stage"
          class="map-stage"
          :class="{ 'is-compact': compact }"
          :aria-busy="loading"
        >
          <div class="map-sheet" :style="sheetStyle" :class="{ 'is-loading': loading || error }">
            <canvas
              ref="canvas"
              :width="canvasPixelWidth"
              :height="canvasPixelHeight"
              aria-label="地图预览"
              role="img"
            />
            <button
              v-for="target in visibleTargets"
              :key="target.key"
              type="button"
              class="map-marker"
              :data-target="target.id"
              :data-exit-state="
                target.id === 'chapter_exit'
                  ? previewStage.exitUnlocked
                    ? 'unlocked'
                    : 'locked'
                  : undefined
              "
              :class="[
                target.category,
                markerEdgeClasses(target.x, target.y),
                { selected: selectedKey === target.key },
              ]"
              :style="markerStyle(target.x, target.y)"
              :aria-label="`地图标记：${target.label}`"
              :aria-pressed="selectedKey === target.key"
              @click="selectedKey = target.key"
            >
              <GameIcon :name="targetIcon(target)" />
              <span>{{ target.label }}</span>
            </button>
            <div
              v-if="playerPosition"
              class="map-player"
              :class="{
                'label-left': playerPosition.tile_x > bounds.width * 0.76,
                'label-below': playerPosition.tile_y < 3,
              }"
              :style="markerPosition(playerPosition.tile_x, playerPosition.tile_y)"
              role="img"
              aria-label="玩家当前位置"
            >
              <span class="map-player-dot" aria-hidden="true" /><span
                class="map-player-label"
                aria-hidden="true"
                >你在这里</span
              >
            </div>
          </div>
          <p v-if="loading" class="map-load-message" role="status">正在展开地图…</p>
          <div v-if="error" class="map-load-message error" role="alert">
            <p>{{ error }}</p>
            <button type="button" class="town-secondary" @click="loadPreview">重新加载地图</button>
          </div>
        </div>
        <div v-if="otherChapter && selectedChapterId != null" class="map-teleport-dock">
          <button
            type="button"
            class="primary map-teleport-action"
            :disabled="!selectedChapterUnlocked"
            :title="selectedChapterLockReason || undefined"
            @click="session.teleportToChapter(selectedChapterId)"
          >
            <GameIcon :name="selectedChapterUnlocked ? 'compass' : 'lock'" />
            <span>{{ selectedChapterUnlocked ? "传送至此章晶柱" : "完成前置章节后解锁" }}</span>
          </button>
        </div>
      </div>

      <aside class="map-sidebar" aria-label="地图地点与人物">
        <div class="map-filters game-segmented" role="group" aria-label="地图标记筛选">
          <button
            v-for="item in filters"
            :key="item.id"
            type="button"
            :aria-label="item.label"
            :title="item.text"
            :aria-pressed="filter === item.id"
            @click="filter = item.id"
          >
            <GameIcon :name="item.icon" />
            <span aria-hidden="true">{{ item.text }}</span>
          </button>
        </div>
        <div class="map-target-list" aria-label="地图目标列表">
          <button
            v-for="target in visibleTargets"
            :key="target.key"
            type="button"
            :data-target="target.id"
            :data-exit-state="
              target.id === 'chapter_exit'
                ? previewStage.exitUnlocked
                  ? 'unlocked'
                  : 'locked'
                : undefined
            "
            :class="`is-${target.category}`"
            :aria-label="`选择${target.label}`"
            :aria-pressed="selectedKey === target.key"
            @click="selectedKey = target.key"
          >
            <GameIcon :name="targetIcon(target)" />
            <span><strong>{{ target.label }}</strong></span>
            <GameIcon name="chevron" />
          </button>
          <p v-if="!visibleTargets.length" class="map-empty">
            {{
              filter === "people"
                ? "这张地图上没有人物"
                : filter === "buildings"
                  ? "这张地图上没有建筑"
                  : "这张地图上没有可选地点"
            }}
          </p>
        </div>
        <section class="map-target-detail" aria-label="所选地图目标">
          <template v-if="selected">
            <h3 class="game-card-title">
              <GameIcon :name="targetIcon(selected)" />{{ selected.label }}
            </h3>
            <p>{{ selected.description }}</p>
            <p v-if="navigationBlock" class="map-access-message">{{ navigationBlock }}</p>
            <button
              type="button"
              class="primary"
              aria-label="前往所选目标"
              :disabled="Boolean(navigationBlock) || loading"
              @click="go"
            >
              <GameIcon name="compass" />{{ otherChapter ? "传送并前往" : "前往" }}
            </button>
          </template>
          <p v-else class="map-detail-hint">
            {{
              otherChapter && !selectedChapterUnlocked
                ? selectedChapterLockReason
                : otherChapter
                  ? "点选地图标记或上方列表可传送并寻路前往，也可直接点击地图区右下角的「传送至此章晶柱」。"
                  : "点选地图上的标记或上方列表，查看地点说明并自动寻路前往。"
            }}
          </p>
        </section>
      </aside>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  THEME_MAP,
  loadChapterAtlasManifest,
  renderChapterMapPreview,
  type ChapterCompiledMap,
} from "../../../shared/world/chapterMap";
import GameSelect from "../shared/GameSelect.vue";
import GameIcon from "../shared/GameIcon.vue";
import { useSession } from "../shared/session";
import {
  getWorldMap,
  stageContextFor,
  worldConfig,
} from "../game/config/worldConfig";
import { paintMapPreview } from "../game/config/worldRender";
import { getOrBuildChapterMapBundle } from "../game/world/chapterMapRuntime";
import {
  buildChapterMapOptions,
  buildMapChoices,
  computeFittedMapSize,
  computeMarkerEdgeClasses,
  computeMarkerPercentPosition,
  filterMapChoices,
  resolveMapNavigationBlock,
  targetIcon,
  type MapChoice,
  type MapFilterKind,
} from "./mapTargets";

const session = useSession();
const selectedChapterId = ref(session.currentChapterId ?? undefined);
const otherChapter = computed(
  () => selectedChapterId.value != null && selectedChapterId.value !== session.currentChapterId,
);
const selectedChapter = computed(() =>
  session.orderedChapters.find((chapter) => chapter.id === selectedChapterId.value),
);
const selectedChapterUnlocked = computed(
  () => selectedChapterId.value == null || session.isChapterUnlocked(selectedChapterId.value),
);
const selectedChapterLockReason = computed(
  () => session.chapterLockReason(selectedChapterId.value),
);
const previewMap = computed(() =>
  otherChapter.value
    ? "town_hub"
    : (session.world?.player.map_key ?? worldConfig.default_spawn.map_key),
);
const previewProceduralSpec = computed(() => {
  if (previewMap.value !== "town_hub") return null;
  if (!otherChapter.value) {
    const cm = session.world?.chapter_map;
    if (cm?.map_mode === "procedural" && cm.map_config) {
      return {
        chapterId: cm.chapter_id,
        mapRevision: cm.map_revision,
        orderIndex: selectedChapter.value?.order_index ?? 2,
        chapterTitle: selectedChapter.value?.title ?? "",
        config: cm.map_config,
        serverCompiled: cm.map_compiled ?? null,
      };
    }
    return null;
  }
  const ch = selectedChapter.value;
  if (ch?.map_mode === "procedural" && ch.map_config) {
    return {
      chapterId: ch.id,
      mapRevision: ch.map_revision ?? 0,
      orderIndex: ch.order_index,
      chapterTitle: ch.title,
      config: ch.map_config,
      serverCompiled: null,
    };
  }
  return null;
});
const previewCompiledMap = ref<ChapterCompiledMap | null>(null);
const effectiveCompiledMap = computed(() =>
  previewProceduralSpec.value
    ? (previewProceduralSpec.value.serverCompiled ?? previewCompiledMap.value)
    : null,
);
const previewSpecKey = computed(() => {
  const spec = previewProceduralSpec.value;
  if (!spec) return "fixed";
  return `${spec.chapterId ?? "none"}:${spec.mapRevision}:${spec.config.theme}:${spec.config.scale_mode}:${spec.config.seed}`;
});
watch(
  previewSpecKey,
  () => {
    previewCompiledMap.value = null;
    selectedKey.value = "";
  },
  { flush: "sync" },
);
const chapterOptions = computed(() =>
  buildChapterMapOptions(
    session.orderedChapters,
    session.taskChapters,
    session.currentChapterId,
    (chapterId) => session.isChapterUnlocked(chapterId),
  ),
);
const previewStage = computed(() =>
  stageContextFor(
    selectedChapterId.value ?? null,
    session.orderedChapters,
    session.taskChapters.find((chapter) => chapter.id === selectedChapterId.value),
    effectiveCompiledMap.value,
    session.demoPass,
  ),
);
watch(
  () => session.currentChapterId,
  (id) => {
    selectedChapterId.value = id ?? undefined;
  },
);
const filter = ref<MapFilterKind>("all");
const selectedKey = ref("");
const canvas = ref<HTMLCanvasElement>();
const stage = ref<HTMLElement>();
const stageSize = ref({ width: 0, height: 0 }),
  compact = ref(false);
const loading = ref(false),
  error = ref("");
const filters = [
  { id: "all", label: "筛选全部", text: "全部", icon: "compass" },
  { id: "buildings", label: "筛选建筑", text: "建筑", icon: "building" },
  { id: "people", label: "筛选人物", text: "人物", icon: "people" },
] as const;
const currentMap = computed(() =>
  getWorldMap(previewMap.value, {
    building_access: session.world?.building_access,
    stageContext: previewStage.value,
    compiledMap: effectiveCompiledMap.value,
  }),
);
const previewRegionLabel = computed(() => {
  const themeName = previewProceduralSpec.value
    ? THEME_MAP[previewProceduralSpec.value.config.theme]?.name
    : undefined;
  const baseLabel = themeName
    ? `${currentMap.value.label} · ${themeName}`
    : currentMap.value.label;
  return otherChapter.value
    ? `${selectedChapterUnlocked.value ? "跨章预览" : "未解锁预览"} · ${baseLabel}`
    : baseLabel;
});
const boundsWidth = computed(() => currentMap.value.width);
const boundsHeight = computed(() => currentMap.value.height);
const bounds = computed(() => ({
  x: 0,
  y: 0,
  width: boundsWidth.value,
  height: boundsHeight.value,
}));
const canvasPixelWidth = computed(() => boundsWidth.value * 16);
const canvasPixelHeight = computed(() => boundsHeight.value * 16);
const playerPosition = computed(() =>
  !otherChapter.value && session.mapPosition?.map_key === previewMap.value
    ? session.mapPosition
    : null,
);
const fittedSize = computed(() =>
  computeFittedMapSize(
    compact.value,
    stageSize.value.width,
    stageSize.value.height,
    bounds.value,
  ),
);
const sheetStyle = computed(() =>
  fittedSize.value
    ? {
        width: `${fittedSize.value.width}px`,
        height: `${fittedSize.value.height}px`,
      }
    : {
        aspectRatio: `${boundsWidth.value} / ${boundsHeight.value}`,
        width: "100%",
      },
);
const proceduralPending = computed(() =>
  Boolean(previewProceduralSpec.value && !effectiveCompiledMap.value),
);
const targets = computed<MapChoice[]>(() =>
  proceduralPending.value
    ? []
    : buildMapChoices(
        previewMap.value,
        session.world,
        previewStage.value,
        effectiveCompiledMap.value,
      ),
);
const visibleTargets = computed(() =>
  filterMapChoices(targets.value, filter.value),
);
const selected = computed(() =>
  visibleTargets.value.find((target) => target.key === selectedKey.value),
);
const navigationBlock = computed(() =>
  resolveMapNavigationBlock({
    selected: selected.value,
    world: session.world,
    otherChapter: otherChapter.value,
    selectedChapterUnlocked: selectedChapterUnlocked.value,
    selectedChapterLockReason: selectedChapterLockReason.value,
  }),
);
function markerPosition(x: number, y: number) {
  return computeMarkerPercentPosition(x, y, bounds.value);
}
function markerStyle(x: number, y: number) {
  const { left, top } = markerPosition(x, y);
  return { "--tile-x": left, "--tile-y": top };
}
function markerEdgeClasses(x: number, y: number) {
  return computeMarkerEdgeClasses(x, y, bounds.value);
}
function go() {
  if (loading.value || !selected.value || navigationBlock.value) return;
  session.guideTo(
    otherChapter.value
      ? { target: selected.value.id, chapterId: selectedChapterId.value }
      : selected.value.id,
  );
}
let controller: AbortController | undefined,
  generation = 0;
let observer: ResizeObserver | undefined;
let measureFrame: number | null = null;
function cancelScheduledMeasure() {
  if (measureFrame !== null && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(measureFrame);
  }
  measureFrame = null;
}
function measurePreview() {
  const nextCompact = window.innerWidth <= 800;
  const panel = stage.value;
  const nextWidth = panel ? Math.floor(panel.clientWidth) : stageSize.value.width;
  const nextHeight = panel ? Math.floor(panel.clientHeight) : stageSize.value.height;
  const compactChanged = compact.value !== nextCompact;
  const sizeChanged =
    panel != null && (stageSize.value.width !== nextWidth || stageSize.value.height !== nextHeight);
  if (!compactChanged && !sizeChanged) return;
  if (compactChanged) compact.value = nextCompact;
  if (sizeChanged) stageSize.value = { width: nextWidth, height: nextHeight };
  if (nextCompact) void nextTick(revealPlayer);
}
function scheduleMeasurePreview() {
  if (measureFrame !== null) return;
  if (typeof requestAnimationFrame !== "function") {
    measurePreview();
    return;
  }
  measureFrame = requestAnimationFrame(() => {
    measureFrame = null;
    measurePreview();
  });
}
function revealPlayer() {
  const panel = stage.value,
    player = playerPosition.value;
  if (!compact.value || !panel || !player) return;
  const width = fittedSize.value?.width || Math.floor(panel.clientWidth),
    height =
      fittedSize.value?.height ||
      Math.floor((width * bounds.value.height) / bounds.value.width);
  const x = ((player.tile_x + 0.5 - bounds.value.x) / bounds.value.width) * width;
  const y = ((player.tile_y + 0.5 - bounds.value.y) / bounds.value.height) * height;
  panel.scrollLeft = Math.max(0, Math.min(x - panel.clientWidth / 2, width - panel.clientWidth));
  panel.scrollTop = Math.max(0, Math.min(y - panel.clientHeight / 2, height - panel.clientHeight));
}
async function loadPreview() {
  controller?.abort();
  controller = new AbortController();
  const current = ++generation,
    mapKey = previewMap.value,
    spec = previewProceduralSpec.value,
    signal = controller.signal;
  loading.value = true;
  error.value = "";
  try {
    if (mapKey === "town_hub" && spec) {
      const manifest = await loadChapterAtlasManifest(signal);
      if (current !== generation || signal.aborted) return;
      const bundle = getOrBuildChapterMapBundle(
        {
          chapterId: spec.chapterId,
          mapRevision: spec.mapRevision,
          chapterIndex: spec.orderIndex >= 2 ? spec.orderIndex : 2,
          chapterTitle: spec.chapterTitle,
          config: spec.config,
        },
        manifest,
      );
      previewCompiledMap.value = spec.serverCompiled ?? bundle.compiled;
      await nextTick();
      if (!canvas.value || current !== generation || signal.aborted) return;
      const drawBounds = {
        x: 0,
        y: 0,
        width: bundle.townMeta.width,
        height: bundle.townMeta.height,
      };
      const timeOfDay =
        THEME_MAP[spec.config.theme]?.defaultTime === "night" ? "night" : "day";
      await renderChapterMapPreview(canvas.value, {
        tiledMap: bundle.tiledMap,
        townMeta: bundle.townMeta,
        manifest,
        bounds: drawBounds,
        timeOfDay,
        signal,
      });

    } else {
      previewCompiledMap.value = null;
      await nextTick();
      if (!canvas.value || current !== generation || signal.aborted) return;
      await paintMapPreview(canvas.value, mapKey, signal, bounds.value);
    }
  } catch (failure) {
    if (current === generation && !signal.aborted)
      error.value = failure instanceof Error ? failure.message : "地图暂时无法展开，请重试。";
  } finally {
    if (current === generation) {
      loading.value = false;
      if (!error.value) void nextTick(revealPlayer);
    }
  }
}
watch([previewMap, previewSpecKey], ([nextMap, nextKey], [prevMap, prevKey]) => {
  if (nextMap === prevMap && nextKey === prevKey) return;
  void loadPreview();
});
watch([filter, selectedChapterId], () => {
  selectedKey.value = "";
});
onMounted(() => {
  measurePreview();
  void loadPreview();
  if (typeof ResizeObserver !== "undefined" && stage.value) {
    observer = new ResizeObserver(scheduleMeasurePreview);
    observer.observe(stage.value);
  }
  window.addEventListener("resize", scheduleMeasurePreview);
});
onBeforeUnmount(() => {
  generation++;
  controller?.abort();
  cancelScheduledMeasure();
  observer?.disconnect();
  window.removeEventListener("resize", scheduleMeasurePreview);
});
</script>

<style scoped>
.map-workspace {
  --map-border: var(--game-line, #d7c7a9);
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
  color: var(--game-ink, #513b28);
}

.map-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(240px, 272px);
  gap: var(--game-gap);
  min-height: 0;
  flex: 1;
}

.map-main {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--game-line, #d7c7a9);
  border-radius: var(--game-radius);
  background: #2f4936;
  overflow: hidden;
}

.map-chapter-picker {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  flex-shrink: 0;
  min-height: var(--game-panel-header-height, 2.25rem);
  padding: 5px 12px;
  border-bottom: 1px solid var(--game-line, #d7c7a9);
  background: #e9e5da;
  color: var(--game-forest, #284b43);
}

.map-picker-control {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 15rem;
  min-width: 0;
  max-width: 31rem;
}

.map-picker-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: var(--game-forest, #284b43);
}

.map-picker-control :deep(.game-select) {
  flex: 1;
  width: 100%;
}

.map-preview-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  min-width: 0;
}

.map-preview-region {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border: 1px solid #d4c6ac;
  border-radius: 999px;
  background: var(--game-paper, #fbf5e9);
  color: var(--game-muted, #7c6b55);
  font-size: var(--game-caption-size, 0.8125rem);
  font-weight: 600;
  line-height: 1.35;
  white-space: nowrap;
}

.map-preview-region > .game-icon {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
  color: #b48636;
}

.map-preview-region.is-cross-chapter {
  border-color: #d3b26d;
  background: #fbf1d8;
  color: #6b4e1e;
}

.map-stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
  flex: 1;
  overflow: hidden;
  overscroll-behavior: contain;
  background: #2f4936;
}

.map-stage.is-compact {
  display: block;
  overflow: auto;
}

.map-sheet {
  position: relative;
  flex-shrink: 0;
  width: 100%;
  container-type: inline-size;
}

.map-sheet.is-loading {
  visibility: hidden;
}

.map-sheet canvas {
  display: block;
  width: 100%;
  height: 100%;
  image-rendering: pixelated;
}

/* Floating bottom-right cross-chapter shrine teleport action */
.map-teleport-dock {
  position: absolute;
  right: 16px;
  bottom: 16px;
  z-index: 6;
  max-width: calc(100% - 32px);
  padding: 3px;
  border: 1px solid rgba(230, 190, 118, 0.62);
  border-radius: 10px;
  background: rgba(16, 37, 29, 0.86);
  backdrop-filter: blur(6px);
  box-shadow:
    0 8px 22px rgba(8, 22, 16, 0.45),
    0 2px 6px rgba(8, 22, 16, 0.28);
}

.map-teleport-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  max-width: 100%;
  min-height: max(36px, var(--game-control-height));
  padding: 6px 14px;
  border: 1px solid rgba(238, 204, 134, 0.68);
  border-radius: 7px;
  background: linear-gradient(180deg, #2d5c49 0%, #204335 100%);
  color: #fff6de;
  font-size: var(--game-label-size, 0.875rem);
  font-weight: 600;
  line-height: 1.35;
  box-shadow: none;
}

.map-teleport-action > .game-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: var(--game-gold, #e6be76);
}

.map-teleport-action:hover:not(:disabled) {
  border-color: #f5d892;
  background: linear-gradient(180deg, #376d57 0%, #275140 100%);
  color: #fffaf0;
}

.map-teleport-action:focus-visible {
  border-color: var(--game-forest, #284b43);
  background: #e8eddf;
  color: var(--game-forest, #284b43);
}

.map-teleport-action:focus-visible > .game-icon {
  color: currentColor;
}

/* Map stage markers */
.map-marker {
  position: absolute;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  left: clamp(0px, var(--tile-x) - 17px, 100% - 34px);
  top: clamp(0px, var(--tile-y) - 17px, 100% - 34px);
  min-height: 0;
  min-width: 0;
  padding: 0;
  background: transparent;
  border: 0;
  box-shadow: none;
  color: #fff4cf;
  text-shadow: 0 1px 2px #13231b;
}

.map-marker .game-icon {
  position: relative;
  z-index: 2;
  width: 23px;
  height: 23px;
  padding: 3px;
  border: 1px solid #d8bf78;
  border-radius: 6px;
  background: #274c37eb;
  color: #f8e8bb;
  box-shadow: 0 2px 5px #0f241b8c;
  transition:
    transform 0.14s ease,
    border-color 0.14s ease,
    background-color 0.14s ease;
}

.map-marker span {
  position: absolute;
  z-index: 1;
  top: 100%;
  left: 50%;
  transform: translateX(-50%);
  max-width: min(28cqw, 12rem);
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 2px 5px;
  border: 1px solid rgba(216, 191, 120, 0.24);
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
  background: #1b3128ee;
}

.map-marker.edge-right span { left: auto; right: 0; transform: none; }
.map-marker.edge-left span { left: 0; transform: none; }
.map-marker.edge-bottom span { top: auto; bottom: 100%; }

.map-marker:hover .game-icon {
  border-color: #f3d78d;
  transform: translateY(-1px);
}

.map-marker.person .game-icon {
  color: #fff4c4;
  border-color: #e4c089;
  background: #7b5637f0;
}

/* Teleport Shrine: star-pine teal-gold emblem */
.map-marker[data-target="teleport_shrine"] .game-icon {
  border-radius: 999px;
  border-color: #84e4d5;
  background: linear-gradient(180deg, #1b5953 0%, #133e3a 100%);
  color: #dcfff8;
  box-shadow:
    0 0 0 2px rgba(132, 228, 213, 0.25),
    0 2px 6px rgba(8, 24, 21, 0.76);
}

.map-marker[data-target="teleport_shrine"] span {
  border-color: rgba(132, 228, 213, 0.45);
  background: #113230f2;
  color: #dcfff8;
}

/* South Gate Entry: warm sage-gold return signpost */
.map-marker[data-target="chapter_entry"] .game-icon {
  border-color: #e6be76;
  background: linear-gradient(180deg, #2d5843 0%, #1f3f30 100%);
  color: #fde6aa;
}

.map-marker[data-target="chapter_entry"] span {
  border-color: rgba(230, 190, 118, 0.42);
  background: #193327f2;
  color: #faecc4;
}

/* East Gate Exit: unlocked bright emerald-gold vs locked muted bark */
.map-marker[data-target="chapter_exit"][data-exit-state="unlocked"] .game-icon {
  border-color: #f4d382;
  background: linear-gradient(180deg, #2f6c4d 0%, #204d37 100%);
  color: #fff5ca;
  box-shadow:
    0 0 0 2px rgba(244, 211, 130, 0.28),
    0 2px 6px rgba(9, 25, 18, 0.72);
}

.map-marker[data-target="chapter_exit"][data-exit-state="unlocked"] span {
  border-color: rgba(244, 211, 130, 0.48);
  background: #1a412ef2;
  color: #fff4cd;
}

.map-marker[data-target="chapter_exit"][data-exit-state="locked"] .game-icon {
  border-color: #b7a795;
  background: #4a433beb;
  color: #dfd3c4;
  box-shadow: 0 2px 5px rgba(15, 18, 16, 0.56);
}

.map-marker[data-target="chapter_exit"][data-exit-state="locked"] span {
  border-color: rgba(183, 167, 149, 0.36);
  background: #342f29ee;
  color: #ddd2c3;
}

/* Selected marker overrides */
.map-marker.selected .game-icon,
.map-marker:focus-visible .game-icon {
  z-index: 3;
}

.map-marker.selected .game-icon {
  border-color: #fff6dc;
  background: #a87d2e;
  color: #fffdf6;
  box-shadow:
    0 0 0 2px rgba(255, 245, 214, 0.42),
    0 3px 8px rgba(10, 24, 18, 0.78);
}

.map-marker.selected span {
  border-color: #fff3cf;
  background: #ecd089;
  color: #1f3428;
  text-shadow: none;
}

.map-marker:focus-visible {
  background: transparent;
  text-decoration: none;
}

.map-marker:focus-visible span {
  border-color: #fff6dc;
  background: #f3dc9e;
  color: #1c3125;
  text-shadow: none;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.map-player {
  position: absolute;
  z-index: 5;
  width: 16px;
  height: 16px;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.map-player-dot {
  display: block;
  width: 16px;
  height: 16px;
  border: 3px solid #fff9df;
  border-radius: 50%;
  background: #42bdd0;
  box-shadow:
    0 0 0 2px #173d43,
    0 2px 5px #10281e88;
}

.map-player-label {
  position: absolute;
  left: calc(100% + 5px);
  bottom: calc(100% - 2px);
  padding: 3px 7px;
  border: 1px solid #c7ddce;
  border-radius: 10px;
  background: #163f3aef;
  color: #fff7df;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
  text-shadow: 0 1px 1px #10281e;
}

.map-player.label-left .map-player-label {
  left: auto;
  right: calc(100% + 5px);
}

.map-player.label-below .map-player-label {
  top: calc(100% - 2px);
  bottom: auto;
}

.map-load-message {
  position: absolute;
  z-index: 5;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  margin: 0;
  max-width: 90%;
  padding: 16px 22px;
  border: 1px solid var(--game-line, #d7c7a9);
  border-radius: var(--game-control-radius, 8px);
  background: var(--game-paper, #fbf5e9);
  color: var(--game-ink, #513b28);
}

.map-load-message p {
  margin: 0 0 12px;
}

/* Right sidebar */
.map-sidebar {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--game-line, #d7c7a9);
  border-radius: var(--game-radius);
  background: var(--game-paper, #fbf5e9);
  overflow: hidden;
}

.map-filters {
  align-self: stretch;
  flex-shrink: 0;
  margin: 10px 10px 4px;
}

.map-filters button {
  flex: 1 1 0;
  padding: 5px 8px;
  font-size: var(--game-caption-size, 0.8125rem);
}

.map-filters .game-icon {
  width: 15px;
  height: 15px;
}

.map-target-list {
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 6px 10px 10px;
}

.map-target-list button {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  min-height: max(40px, var(--game-control-height));
  padding: 7px 10px;
  border: 1px solid transparent;
  border-radius: var(--game-control-radius, 8px);
  background: transparent;
  text-align: left;
  color: var(--game-ink, #513b28);
}

.map-target-list button:hover:not([aria-pressed="true"]) {
  background: #eee9dd;
}

.map-target-list button[aria-pressed="true"] {
  background: #e8eddf;
  border-color: #b8c7ab;
  color: var(--game-forest, #284b43);
}

.map-target-list button > .game-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: #5e745e;
}

.map-target-list button.is-person > .game-icon:first-child {
  color: #8a5c36;
}

.map-target-list button[data-target="teleport_shrine"] > .game-icon:first-child {
  color: #1f6b63;
}

.map-target-list button[data-target="chapter_exit"][data-exit-state="locked"] > .game-icon:first-child {
  color: #8a7c6b;
}

.map-target-list button[aria-pressed="true"] > .game-icon {
  color: var(--game-forest, #284b43);
}

.map-target-list button > span {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.map-target-list button > .game-icon:last-child {
  width: 14px;
  height: 14px;
  margin-left: auto;
  color: var(--game-muted, #7c6b55);
}

.map-target-list strong {
  font-size: var(--game-label-size, 0.875rem);
  font-weight: 600;
}

.map-empty {
  margin: 0;
  padding: 20px 12px;
  text-align: center;
  color: var(--game-muted, #7c6b55);
  line-height: 1.6;
  font-size: var(--game-label-size, 0.875rem);
}

.map-target-detail {
  flex-shrink: 0;
  padding: 14px;
  border-top: 1px solid var(--map-border);
  background: #f3ecdc;
}

.map-target-detail h3 {
  margin: 0 0 6px;
  color: var(--game-forest, #284b43);
  font-size: var(--game-label-size, 0.875rem);
}

.map-target-detail p {
  margin: 0 0 12px;
  line-height: 1.65;
  font-size: var(--game-caption-size, 0.8125rem);
  color: var(--game-ink, #513b28);
}

.map-target-detail .map-detail-hint {
  margin: 0;
  color: var(--game-muted, #7c6b55);
  line-height: 1.6;
}

.map-target-detail button {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: var(--game-control-height);
}

.map-target-detail button > .game-icon {
  width: 16px;
  height: 16px;
}

.map-access-message {
  padding: 6px 9px;
  border: 1px solid #d9c4a3;
  border-radius: 6px;
  background: #fbf4e6;
  color: #7c5629;
}

@media (max-width: 800px) {
  .map-layout {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding: 0;
    overflow: auto;
  }
  .map-main {
    min-height: 360px;
  }
  .map-stage {
    min-height: 300px;
    max-height: 50dvh;
  }
  .map-teleport-dock {
    right: 14px;
    bottom: 14px;
    max-width: calc(100% - 28px);
  }
  .map-sidebar {
    min-height: 280px;
    max-height: 560px;
  }
  .map-target-list {
    max-height: 240px;
    flex: auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .map-marker .game-icon {
    transition: none;
  }
  .map-marker:hover .game-icon {
    transform: none;
  }
}
</style>

<style>
html[data-reduced-motion="true"] .game-workspace .map-marker .game-icon {
  transition: none;
}
html[data-reduced-motion="true"] .game-workspace .map-marker:hover .game-icon {
  transform: none;
}
</style>
